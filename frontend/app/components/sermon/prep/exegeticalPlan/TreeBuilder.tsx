'use client';

import React from 'react';

import { useTranslation } from '@locales/useTranslation';

import '@locales/i18n';
import TreeNode from './TreeNode';

import type { ExegeticalPlanNode } from '@/models/models';


interface TreeBuilderProps {
  tree: ExegeticalPlanNode[];
  focusedId: string | null;
  expand: Record<string, boolean>;
  onTitleChange: (id: string, value: string) => Promise<unknown> | void;
  onFocus: (id: string) => void;
  onBlur: (id: string) => void;
  onRemove: (id: string) => void;
  onAddChild: (id: string) => void;
  onAddSibling: (id: string) => void;
  onPromote: (id: string) => void;
  onDemote: (id: string) => void;
  onAddMainPoint: () => void;
}

const TreeBuilder: React.FC<TreeBuilderProps> = ({
  tree,
  focusedId,
  expand,
  onTitleChange,
  onFocus,
  onBlur,
  onRemove,
  onAddChild,
  onAddSibling,
  onPromote,
  onDemote,
  onAddMainPoint
}) => {
  const { t } = useTranslation();

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h5 className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wide">
          {t('wizard.steps.exegeticalPlan.builder.title')}
        </h5>
      </div>

      {(!tree || tree.length === 0) ? (
        <div className="text-center py-6">
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
            {t('wizard.steps.exegeticalPlan.builder.empty')}
          </p>
          <button
            onClick={onAddMainPoint}
            title={t('wizard.steps.exegeticalPlan.builder.tooltips.addMain') as string}
            className="px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md transition-colors"
          >
            {t('wizard.steps.exegeticalPlan.builder.addMainPoint')}
          </button>
        </div>
      ) : (
        <div className="space-y-1">
          {tree.map((node, index) => {
            const isLast = index === tree.length - 1;
            return (
              <div key={node.id} className="relative">
                {/* Vertical line connecting root siblings (not after last) */}
                {!isLast && (
                  <div className="absolute left-0 top-10 bottom-[-4px] w-px bg-blue-400 dark:bg-blue-500" />
                )}
                <TreeNode
                  node={node}
                  index={index}
                  focusedId={focusedId}
                  onTitleChange={onTitleChange}
                  onFocus={onFocus}
                  onBlur={onBlur}
                  onRemove={onRemove}
                  onAddChild={onAddChild}
                  onAddSibling={onAddSibling}
                  onPromote={onPromote}
                  onDemote={onDemote}
                  expand={expand}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default TreeBuilder;
