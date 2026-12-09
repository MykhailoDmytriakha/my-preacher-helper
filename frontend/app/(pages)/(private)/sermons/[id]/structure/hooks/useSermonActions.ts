import { useState, useCallback, useEffect, useRef } from "react";
import { toast } from 'sonner';

import { useStructureWriter } from "@/components/sermon/structureWriter";
import { Sermon, Item, Thought, ThoughtsBySection } from "@/models/models";
import { debugLog } from "@/utils/debugMode";
import { skippedWrite, type WriteOperation } from '@/utils/recoverableWrite';
import { deleteSermonThought } from '@/utils/sermonThoughtEdits';
import { useTranslation } from "@locales/useTranslation";

import { trackThoughtPlacement } from '../utils/structure';

interface UseSermonActionsProps {
    sermon: Sermon | null;
    setSermon: React.Dispatch<React.SetStateAction<Sermon | null>>;
    containers: Record<string, Item[]>;
    setContainers: React.Dispatch<React.SetStateAction<Record<string, Item[]>>>;
    containersRef: React.MutableRefObject<Record<string, Item[]>>;
    pendingThoughtPlacements?: Set<Promise<unknown>>;
    onPlacementCaptured?: (thoughtId: string, containers: Record<string, Item[]>) => void;
}

const structureFromContainers = (containers: Record<string, Item[]>): ThoughtsBySection => ({
    introduction: (containers.introduction || []).map((it) => it.id),
    main: (containers.main || []).map((it) => it.id),
    conclusion: (containers.conclusion || []).map((it) => it.id),
    ambiguous: (containers.ambiguous || []).map((it) => it.id),
});

export function useSermonActions({
    sermon,
    setSermon,
    containers,
    setContainers,
    containersRef,
    pendingThoughtPlacements,
    onPlacementCaptured,
}: UseSermonActionsProps) {
    const { t } = useTranslation();
    const writer = useStructureWriter();
    const [editingItem, setEditingItem] = useState<Item | null>(null);
    const [addingThoughtToSection, setAddingThoughtToSection] = useState<string | null>(null);
    const sermonRef = useRef(sermon);
    useEffect(() => {
        sermonRef.current = sermon;
    }, [sermon]);

    const handleEdit = useCallback((item: Item) => {
        setEditingItem(item);
        setAddingThoughtToSection(null);
    }, []);

    const handleCloseEdit = useCallback(() => {
        setEditingItem(null);
        setAddingThoughtToSection(null);
    }, []);

    const handleAddThoughtToSection = useCallback((sectionId: string, outlinePointId?: string) => {
        debugLog('Structure: add thought requested', { sectionId, outlinePointId });
        const emptyThought: Item = {
            id: `temp-${Date.now()}`,
            content: '',
            requiredTags: [],
            customTagNames: [],
            outlinePointId,
        };
        setEditingItem(emptyThought);
        setAddingThoughtToSection(sectionId);
    }, []);

    const handleDeleteThought = useCallback((sermonId: string, shown: Thought): WriteOperation => {
        if (sermonRef.current?.id !== sermonId) return skippedWrite();
        const thoughtId = shown.id;

        const sameOpening = (current: Sermon | null): current is Sermon => {
            if (current?.id !== sermonId) return false;
            const live = current.thoughts.find(candidate => candidate.id === thoughtId);
            return !live || live.date === shown.date;
        };
        // The writer removes the thought from both saved lists in this edit. The visible board can
        // still carry an AI preview, so remove the card from that current layout after capture.
        const persistence = writer.deleteThought(sermonId, shown).then(() => {
            if (!sameOpening(sermonRef.current)) return;
            const next = Object.fromEntries(Object.entries(containersRef.current)
                .map(([section, items]) => [section, items.filter(card => card.id !== thoughtId)]));
            containersRef.current = next;
            setContainers(next);
            setSermon(current => sameOpening(current) ? deleteSermonThought(current, thoughtId) : current);
            onPlacementCaptured?.(thoughtId, next);
        });
        void persistence.catch(() => undefined);
        trackThoughtPlacement(persistence, pendingThoughtPlacements);
        return persistence;
    }, [containersRef, pendingThoughtPlacements, setContainers, setSermon, writer, onPlacementCaptured]);

    const handleMoveToAmbiguous = (itemId: string, fromContainerId: string): WriteOperation => {
        if (!sermon || !['introduction', 'main', 'conclusion'].includes(fromContainerId)) return skippedWrite();
        const sourceItems = containers[fromContainerId] || [];
        const item = sourceItems.find(candidate => candidate.id === itemId);
        const thought = sermon.thoughts.find(candidate => candidate.id === itemId);
        if (!item || !thought) return skippedWrite();
        const previous = containersRef.current;
        const updatedContainers = {
            ...containers,
            [fromContainerId]: sourceItems.filter(candidate => candidate.id !== itemId),
            ambiguous: [...(containers.ambiguous || []), { ...item, outlinePointId: null, subPointId: null, requiredTags: [] }],
        };
        setContainers(updatedContainers);
        containersRef.current = updatedContainers;
        const persistence = writer.updateStructure(sermon.id, structureFromContainers(updatedContainers), sermon.structure, {
            thoughtIds: [itemId],
            thoughtUpdates: [{ thought: {
                ...thought, tags: (item.customTagNames || []).map(tag => tag.name), outlinePointId: null, subPointId: null,
            }, baseThought: thought }],
        }).then(() => {
            onPlacementCaptured?.(itemId, containersRef.current);
        }).catch(error => {
            setContainers(previous);
            containersRef.current = previous;
            toast.error(t('errors.failedToSaveStructure'));
            throw error;
        });
        void persistence.catch(() => undefined);
        trackThoughtPlacement(persistence, pendingThoughtPlacements);
        return persistence;
    };

    return {
        editingItem,
        addingThoughtToSection,
        handleEdit,
        handleCloseEdit,
        handleAddThoughtToSection,
        handleDeleteThought,
        handleMoveToAmbiguous,
    };
}
