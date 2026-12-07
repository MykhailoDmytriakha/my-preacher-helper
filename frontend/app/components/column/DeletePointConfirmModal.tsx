"use client";

import { useEffect, useState } from "react";

import ConfirmModal from "@/components/ui/ConfirmModal";
import { useTranslation } from "@locales/useTranslation";

import { TRANSLATION_COMMON_DELETE } from "./constants";

interface DeletePointConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  pointName: string;
  /** How many thoughts the point holds: they stay in the section, without a point. */
  thoughtCount?: number;
  /** Plan text is written under the point or under one of its sub-points: it leaves with the point. */
  hasPlanText?: boolean;
}

export function DeletePointConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  pointName,
  thoughtCount = 0,
  hasPlanText = false,
}: DeletePointConfirmModalProps) {
  const [inputValue, setInputValue] = useState("");
  const { t } = useTranslation();

  useEffect(() => {
    if (isOpen) {
      setInputValue("");
    }
  }, [isOpen]);

  const isMatch = inputValue.trim() === pointName.trim();

  return (
    <ConfirmModal
      isOpen={isOpen}
      onClose={onClose}
      onConfirm={onConfirm}
      title={t("structure.deletePointConfirmTitle", { defaultValue: "Delete Structure Point" })}
      description={t("structure.deletePointConfirmDesc", {
        defaultValue: "The point will be deleted. Its thoughts and sketches stay in the section, without a point.",
      })}
      confirmText={t(TRANSLATION_COMMON_DELETE, { defaultValue: "Delete" })}
      isDestructive={true}
      confirmDisabled={!isMatch}
    >
      {thoughtCount > 0 && (
        <p className="mb-3 text-sm text-gray-700 dark:text-gray-300">{t('structure.deletePointThoughts', { number: thoughtCount })}</p>
      )}
      {hasPlanText && (
        <p className="mb-3 text-sm text-gray-700 dark:text-gray-300">{t('structure.deletePointPlanText')}</p>
      )}
      <p className="mb-2 text-sm text-gray-500 dark:text-gray-400">{t('structure.deletePointTypeName')}</p>
      <div className="mb-4 select-all rounded-lg border border-gray-200 bg-gray-50 p-3 text-center font-medium text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200">
        {pointName}
      </div>
      <input
        type="text"
        value={inputValue}
        onChange={(event) => setInputValue(event.target.value)}
        placeholder={pointName}
        className="w-full rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm text-gray-900 shadow-sm focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:focus:border-red-500"
      />
    </ConfirmModal>
  );
}
