"use client";

import { X, Plus, Trash2, Lightbulb } from "lucide-react";
import React, { useState, useEffect, useRef } from "react";
import { toast } from "sonner";

import MarkdownDisplay from '@/components/MarkdownDisplay';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { useConfirm } from '@/hooks/useConfirm';
import { useModalLayer } from '@/hooks/useModalLayer';
import { SermonPoint, Thought } from "@/models/models";
import { markdownPreviewText } from '@/utils/markdownPlainText';
import { INNER_FRAME_SIDE, OUTER_FRAME_SIDE, WORDS_IN_OUTER_FRAME } from '@/utils/phoneWidth';
import { announceIfPersisted, awaitAcceptance, type WriteSubmission } from '@/utils/recoverableWrite';
import { writeFailureTranslationKey } from '@/utils/writeRecovery';
import { useTranslation } from "@locales/useTranslation";

interface KeyFragmentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  outlinePoint: SermonPoint;
  thoughts: Thought[];
  onThoughtSave: (updatedThought: Thought) => WriteSubmission;
  subject?: unknown;
}

interface ActiveSelection {
  text: string;
  range: Range;
  thoughtId: string;
}

const KeyFragmentsModal: React.FC<KeyFragmentsModalProps> = ({
  isOpen,
  onClose,
  outlinePoint,
  thoughts,
  onThoughtSave,
  subject,
}) => {
  const { t } = useTranslation();
  const [localThoughts, setLocalThoughts] = useState<Thought[]>(thoughts);
  const { confirm, confirmDialog, withdraw } = useConfirm();
  useEffect(() => () => { withdraw(); }, [isOpen, subject, outlinePoint.id, withdraw]);
  const current = useRef({ localThoughts, isOpen, subject });
  current.current = { localThoughts, isOpen, subject };
  const confirmRemoval = async (thought: Thought) => {
    const shown = JSON.stringify(thought);
    if (!await confirm({ title: { key: 'common.deleteItem.title' },
      description: { key: 'common.deleteItem.description' }, confirmText: { key: 'common.delete' }, cancelText: { key: 'common.cancel' } })) return false;
    return current.current.isOpen && current.current.subject === subject
      && JSON.stringify(current.current.localThoughts.find(item => item.id === thought.id)) === shown;
  };
  const [activeSelection, setActiveSelection] = useState<ActiveSelection | null>(null);
  const [showInstructions, setShowInstructions] = useState(true);
  const selectionPopupRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  // Update local thoughts when props change
  useEffect(() => {
    setLocalThoughts(thoughts);
  }, [thoughts]);

  // Handle click outside to close selection popup
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        selectionPopupRef.current &&
        !selectionPopupRef.current.contains(event.target as Node)
      ) {
        setActiveSelection(null);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  /* Escape and the page lock come from the one shared rule (`useModalLayer`). */
  const layer = useModalLayer({ onClose });

  const applyLocalThought = React.useCallback((updatedThought: Thought) => {
    setLocalThoughts((prev) =>
      prev.map((thought) => (thought.id === updatedThought.id ? updatedThought : thought))
    );
  }, []);

  // Handle text selection
  const handleMouseUp = () => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return;
    }

    const range = selection.getRangeAt(0);
    // The selection, not the range: it keeps the line breaks between paragraphs and list items.
    const selectedText = selection.toString().trim();

    if (selectedText.length === 0) {
      return;
    }

    // Find which thought was selected
    let thoughtElement = range.commonAncestorContainer as HTMLElement;
    while (
      thoughtElement &&
      (!thoughtElement.dataset || !thoughtElement.dataset.thoughtId)
    ) {
      if (thoughtElement.parentElement) {
        thoughtElement = thoughtElement.parentElement;
      } else {
        break;
      }
    }

    if (
      thoughtElement &&
      thoughtElement.dataset &&
      thoughtElement.dataset.thoughtId
    ) {
      const thoughtId = thoughtElement.dataset.thoughtId;
      setActiveSelection({
        text: selectedText,
        range,
        thoughtId,
      });
    }
  };

  // Add fragment to a thought
  const handleAddFragment = async () => {
    if (!activeSelection) return;

    const { text: fragmentText, thoughtId } = activeSelection;
    const thought = localThoughts.find((t) => t.id === thoughtId);
    
    if (!thought) {
      toast.error(t("errors.thoughtNotFound"));
      setActiveSelection(null);
      return;
    }

    const newKeyFragments = [
      ...(thought.keyFragments || []),
      fragmentText,
    ];

    try {
      const acceptance = await updateThoughtOnBackend(thoughtId, newKeyFragments);
      setActiveSelection(null);
      announceIfPersisted(acceptance, () => toast.success(t("plan.fragmentAdded")));
    } catch (error) {
      console.error("Failed to add fragment:", error);
      toast.error(t(writeFailureTranslationKey(error, "errors.failedToAddFragment")));
    }
  };

  // Remove fragment from a thought
  const handleRemoveFragment = async (thoughtId: string, index: number) => {
    const thought = localThoughts.find((t) => t.id === thoughtId);
    
    if (!thought || !thought.keyFragments) {
      toast.error(t("errors.thoughtNotFound"));
      return;
    }

    if (!await confirmRemoval(thought)) return;

    const newKeyFragments = thought.keyFragments.filter((_, i) => i !== index);

    try {
      const acceptance = await updateThoughtOnBackend(thoughtId, newKeyFragments);
      announceIfPersisted(acceptance, () => toast.success(t("plan.fragmentRemoved")));
    } catch (error) {
      console.error("Failed to remove fragment:", error);
      toast.error(t(writeFailureTranslationKey(error, "errors.failedToRemoveFragment")));
    }
  };

  // Remove all fragments from a thought
  const handleRemoveAllFragments = async (thoughtId: string) => {
    const thought = localThoughts.find(item => item.id === thoughtId);
    if (!thought?.keyFragments?.length || !await confirmRemoval(thought)) return;
    try {
      const acceptance = await updateThoughtOnBackend(thoughtId, []);
      announceIfPersisted(acceptance, () => toast.success(t("plan.allFragmentsRemoved")));
    } catch (error) {
      console.error("Failed to remove all fragments:", error);
      toast.error(t(writeFailureTranslationKey(error, "errors.failedToRemoveFragments")));
    }
  };

  // Update thought on backend
  const updateThoughtOnBackend = async (
    thoughtId: string,
    newKeyFragments: string[]
  ): Promise<Awaited<ReturnType<typeof awaitAcceptance>>> => {
    const thought = localThoughts.find((t) => t.id === thoughtId);
    
    if (!thought) {
      throw new Error("Thought not found");
    }

    const updatedThought = {
      ...thought,
      keyFragments: newKeyFragments,
    };

    const previousThought = { ...thought };
    applyLocalThought(updatedThought);

    try {
      return await awaitAcceptance(
        onThoughtSave(updatedThought),
        (error) => toast.error(t(writeFailureTranslationKey(error, 'errors.failedToAddFragment')))
      );
    } catch (error) {
      applyLocalThought(previousThought);
      throw error;
    }
  };

  if (!isOpen) return null;

  return (
    <>
    {confirmDialog}
    <div {...layer} role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center overscroll-contain bg-black bg-opacity-50">
      <div
        ref={modalRef}
        className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col"
      >
        {/* Modal Header */}
        <div className="flex justify-between items-center p-4 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-xl font-semibold text-gray-800 dark:text-white">
            {t("plan.keyFragmentsFor")}: {outlinePoint.text}
          </h2>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        {/* Modal Content */}
        <div className={`py-4 ${OUTER_FRAME_SIDE[4]} overflow-y-auto flex-grow`}>
          {/* Collapsible instructions */}
          <div className="mb-6 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-200 dark:border-blue-800">
            <div 
              className="flex items-center justify-between cursor-pointer"
              onClick={() => setShowInstructions(!showInstructions)}
            >
              <div className="flex items-center space-x-3">
                <Lightbulb className="h-4 w-4 text-blue-600 dark:text-blue-400 flex-shrink-0" />
                <span className="text-sm font-medium text-blue-900 dark:text-blue-200">
                  {t("plan.howToSelectTextShort")}
                </span>
              </div>
              <button className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-200 transition-colors">
                {showInstructions ? (
                  <span className="text-xs">▲</span>
                ) : (
                  <span className="text-xs">▼</span>
                )}
              </button>
            </div>
            
            {showInstructions && (
              <div className="mt-3 pt-3 border-t border-blue-200 dark:border-blue-700">
                <ul className="text-sm text-blue-800 dark:text-blue-300 space-y-1">
                  <li>• {t("plan.selectTextTip1")}</li>
                  <li>• {t("plan.selectTextTip2")}</li>
                  <li>• {t("plan.selectTextTip3")}</li>
                </ul>
              </div>
            )}
          </div>

          <p className={`mb-4 ${WORDS_IN_OUTER_FRAME} text-sm text-gray-600 dark:text-gray-300`}>
            {t("plan.selectTextToMarkAsKeyFragment")}
          </p>

          {localThoughts.length === 0 ? (
            <p className={`${WORDS_IN_OUTER_FRAME} text-gray-500`}>{t("plan.noThoughtsAssigned")}</p>
          ) : (
            <div
              data-testid="thoughts-container"
              className="space-y-6"
              onMouseUp={handleMouseUp}
            >
              {localThoughts.map((thought) => (
                <div key={thought.id} className={`border rounded-lg py-4 ${INNER_FRAME_SIDE[4]} dark:border-gray-700`}>
                  <h3 className="font-medium mb-2 text-gray-800 dark:text-white">
                    {t("plan.thought")}:
                  </h3>
                  
                  {/* Thought Text - Selectable */}
                  <div
                    className={`mb-4 py-3 ${INNER_FRAME_SIDE[3]} bg-gray-50 dark:bg-gray-900 rounded text-gray-800 dark:text-gray-200 user-select-text cursor-text hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors duration-200 border-2 border-transparent hover:border-blue-200 dark:hover:border-blue-700`}
                    data-thought-id={thought.id}
                    data-testid={`thought-text-${thought.id}`}
                    style={{ userSelect: "text" }}
                    title={t("plan.clickAndDragToSelect")}
                  >
                    <MarkdownDisplay content={thought.text} />
                  </div>

                  {/* Key Fragments List */}
                  <div className="mt-2">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="font-medium text-sm text-gray-700 dark:text-gray-300">
                        {t("plan.keyFragments")} 
                        {thought.keyFragments && thought.keyFragments.length > 0 && (
                          <span className="ml-2 px-2 py-0.5 bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300 text-xs rounded-full">
                            {thought.keyFragments.length}
                          </span>
                        )}
                      </h4>
                      {thought.keyFragments && thought.keyFragments.length > 1 && (
                        <button
                          onClick={() => handleRemoveAllFragments(thought.id)}
                          className="text-xs text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 px-2 py-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20"
                          title={t("plan.removeAllFragments")}
                        >
                          {t("actions.clearAll")}
                        </button>
                      )}
                    </div>
                    
                    {thought.keyFragments && thought.keyFragments.length > 0 ? (
                      <ul className="space-y-2">
                        {thought.keyFragments.map((fragment, index) => (
                          <li
                            key={index}
                            className={`flex items-center p-2 bg-blue-50 dark:bg-blue-900/20 text-blue-800 dark:text-blue-200 rounded ${hoverActions.row}`}
                          >
                            <span className="flex-grow">{markdownPreviewText(fragment)}</span>
                            <button
                              onClick={() => handleRemoveFragment(thought.id, index)}
                              className={`ml-2 text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 ${hoverActions.actions}`}
                              title={t("actions.remove")}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-gray-500 dark:text-gray-400">
                        {t("plan.noKeyFragments")}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="border-t border-gray-200 dark:border-gray-700 p-4">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-white rounded hover:bg-gray-300 dark:hover:bg-gray-600"
          >
            {t("actions.close")}
          </button>
        </div>

        {/* Selection Popup */}
        {activeSelection && (
          <div
            ref={selectionPopupRef}
            data-testid="selection-popup"
            className="fixed bg-white dark:bg-gray-800 rounded-lg shadow-lg border border-gray-200 dark:border-gray-700 p-2 z-50"
            style={{
              top: `${
                activeSelection.range.getBoundingClientRect().bottom + 10
              }px`,
              left: `${
                activeSelection.range.getBoundingClientRect().left
              }px`,
            }}
          >
            <button
              onClick={handleAddFragment}
              className="flex items-center px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700"
            >
              <Plus className="h-4 w-4 mr-1" />
              {t("plan.addAsKeyFragment")}
            </button>
          </div>
        )}
      </div>
    </div>
    </>
  );
};

export default KeyFragmentsModal; 
