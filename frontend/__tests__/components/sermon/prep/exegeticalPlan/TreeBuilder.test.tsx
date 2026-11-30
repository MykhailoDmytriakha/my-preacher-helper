import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import { runScenarios } from '@test-utils/scenarioRunner';

jest.mock('@locales/i18n', () => ({}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const translations: Record<string, string> = {
        'wizard.steps.exegeticalPlan.builder.title': 'Exegetical Plan Builder',
        'wizard.steps.exegeticalPlan.builder.addMainPoint': 'Add main point',
        'wizard.steps.exegeticalPlan.builder.empty': 'No points yet. Start by adding a main point.',
        'wizard.steps.exegeticalPlan.builder.tooltips.addMain': 'Add the first main point',
        'wizard.steps.exegeticalPlan.builder.placeholder': 'Enter point title...',
        'wizard.steps.exegeticalPlan.builder.tooltips.delete': 'Delete this point',
        'wizard.steps.exegeticalPlan.builder.tooltips.addChild': 'Add a subpoint',
        'wizard.steps.exegeticalPlan.builder.tooltips.addSibling': 'Add a sibling point',
      };
      return translations[key] || key;
    }
  })
}));

import TreeBuilder from '@/components/sermon/prep/exegeticalPlan/TreeBuilder';

import type { ExegeticalPlanNode } from '@/models/models';

describe('TreeBuilder', () => {
  const mockOnTitleChange = jest.fn();
  const mockOnFocus = jest.fn();
  const mockOnBlur = jest.fn();
  const mockOnRemove = jest.fn();
  const mockOnAddChild = jest.fn();
  const mockOnAddSibling = jest.fn();
  const mockOnAddMainPoint = jest.fn();
  const mockOnPromote = jest.fn();
  const mockOnDemote = jest.fn();

  const defaultProps = {
    tree: [] as ExegeticalPlanNode[],
    focusedId: null,
    expand: {},
    onTitleChange: mockOnTitleChange,
    onFocus: mockOnFocus,
    onBlur: mockOnBlur,
    onRemove: mockOnRemove,
    onAddChild: mockOnAddChild,
    onAddSibling: mockOnAddSibling,
    onAddMainPoint: mockOnAddMainPoint,
    onPromote: mockOnPromote,
    onDemote: mockOnDemote
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Rendering - Empty State', () => {
    it('covers empty states via scenarios', async () => {
      await runScenarios(
        [
          {
            name: 'renders header and empty message',
            run: () => {
              render(<TreeBuilder {...defaultProps} />);
              expect(screen.getByText('Exegetical Plan Builder')).toBeInTheDocument();
              expect(screen.getByText('No points yet. Start by adding a main point.')).toBeInTheDocument();
            }
          },
          {
            name: 'shows add main point button',
            run: () => {
              render(<TreeBuilder {...defaultProps} />);
              const button = screen.getByText('Add main point');
              expect(button).toHaveAttribute('title', 'Add the first main point');
            }
          },
          {
            name: 'hides save button without nodes',
            run: () => {
              render(<TreeBuilder {...defaultProps} />);
              expect(screen.queryByText('Save')).not.toBeInTheDocument();
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  describe('Rendering - With Nodes', () => {
    const treeWithNodes: ExegeticalPlanNode[] = [
      { id: 'node-1', title: 'Point 1', children: [] },
      { id: 'node-2', title: 'Point 2', children: [] }
    ];

    it('covers populated tree rendering', async () => {
      await runScenarios(
        [
          {
            name: 'renders multiple top-level nodes',
            run: () => {
              render(
                <TreeBuilder
                  {...defaultProps}
                  tree={treeWithNodes}
                />
              );
              expect(screen.getAllByPlaceholderText('Enter point title...')).toHaveLength(2);
            }
          },
          {
            name: 'displays the document tree without a separate save button',
            run: () => {
              render(<TreeBuilder {...defaultProps} tree={treeWithNodes} />);
              expect(screen.queryByRole('button', { name: /^(Save|buttons\.save)$/i })).not.toBeInTheDocument();
            }
          },
          {
            name: 'renders nested children when expanded',
            run: () => {
              const nestedTree: ExegeticalPlanNode[] = [
                { id: 'parent', title: 'Parent', children: [{ id: 'child-1', title: 'Child 1', children: [] }] }
              ];
              render(
                <TreeBuilder
                  {...defaultProps}
                  tree={nestedTree}
                  expand={{ parent: true }}
                />
              );
              expect(screen.getAllByPlaceholderText('Enter point title...')).toHaveLength(2);
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  describe('User Interactions', () => {
    it('captures primary user flows', async () => {
      jest.clearAllMocks();
      await runScenarios(
        [
          {
            name: 'adds main point from empty state',
            run: () => {
              render(<TreeBuilder {...defaultProps} />);
              fireEvent.click(screen.getByText('Add main point'));
              expect(mockOnAddMainPoint).toHaveBeenCalled();
            }
          },
          {
            name: 'shows the focused document title',
            run: () => {
              const tree: ExegeticalPlanNode[] = [{ id: 'node-1', title: 'Active title', children: [] }];
              render(
                <TreeBuilder
                  {...defaultProps}
                  tree={tree}
                  focusedId="node-1"
                />
              );
              const input = screen.getByPlaceholderText('Enter point title...') as HTMLInputElement;
              expect(input.value).toBe('Active title');
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  describe('Visual Indicators', () => {
    it('validates connector rendering via scenarios', async () => {
      await runScenarios(
        [
          {
            name: 'shows connectors between siblings',
            run: () => {
              const treeWithNodes: ExegeticalPlanNode[] = [
                { id: 'node-1', title: 'Point 1', children: [] },
                { id: 'node-2', title: 'Point 2', children: [] }
              ];
              const { container } = render(<TreeBuilder {...defaultProps} tree={treeWithNodes} />);
              expect(container.querySelectorAll('.bg-blue-400.dark\\:bg-blue-500').length).toBeGreaterThan(0);
            }
          },
          {
            name: 'omits connector for final sibling',
            run: () => {
              const treeWithNodes: ExegeticalPlanNode[] = [{ id: 'node-1', title: 'Point 1', children: [] }];
              const { container } = render(<TreeBuilder {...defaultProps} tree={treeWithNodes} />);
              const allDivs = container.querySelectorAll('div.relative > div');
              const lastNodeDiv = allDivs[allDivs.length - 1];
              const verticalLine = lastNodeDiv?.querySelector('.absolute.left-0.top-10.bottom-\\[-4px\\]');
              expect(verticalLine).toBeFalsy();
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  describe('Edge Cases', () => {
    it('covers atypical tree data', async () => {
      await runScenarios(
        [
          {
            name: 'null tree handled gracefully',
            run: () => {
              render(<TreeBuilder {...defaultProps} tree={null as any} />);
              expect(screen.getByText('No points yet. Start by adding a main point.')).toBeInTheDocument();
            }
          },
          {
            name: 'undefined tree handled gracefully',
            run: () => {
              render(<TreeBuilder {...defaultProps} tree={undefined as any} />);
              expect(screen.getByText('No points yet. Start by adding a main point.')).toBeInTheDocument();
            }
          },
          {
            name: 'large flat tree renders all nodes',
            run: () => {
              const largeTree: ExegeticalPlanNode[] = Array.from({ length: 20 }, (_, i) => ({
                id: `node-${i}`,
                title: `Point ${i}`,
                children: []
              }));
              render(<TreeBuilder {...defaultProps} tree={largeTree} />);
              expect(screen.getAllByPlaceholderText('Enter point title...')).toHaveLength(20);
            }
          },
          {
            name: 'deep nested tree respects expand map',
            run: () => {
              const deepTree: ExegeticalPlanNode[] = [
                {
                  id: 'level-1',
                  title: 'Level 1',
                  children: [
                    {
                      id: 'level-2',
                      title: 'Level 2',
                      children: [{ id: 'level-3', title: 'Level 3', children: [] }]
                    }
                  ]
                }
              ];
              render(
                <TreeBuilder
                  {...defaultProps}
                  tree={deepTree}
                  expand={{ 'level-1': true, 'level-2': true }}
                />
              );
              expect(screen.getAllByPlaceholderText('Enter point title...')).toHaveLength(3);
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });

  describe('Accessibility', () => {
    it('meets simple accessibility expectations', async () => {
      await runScenarios(
        [
          {
            name: 'heading rendered as h5',
            run: () => {
              render(<TreeBuilder {...defaultProps} />);
              expect(screen.getByText('Exegetical Plan Builder').closest('h5')).toBeInTheDocument();
            }
          },
          {
            name: 'delete action uses a named button',
            run: () => {
              const tree: ExegeticalPlanNode[] = [{ id: 'node-1', title: 'Point 1', children: [] }];
              render(<TreeBuilder {...defaultProps} tree={tree} />);
              expect(screen.getByRole('button', { name: 'Delete this point' }).tagName).toBe('BUTTON');
            }
          },
          {
            name: 'add main point button provides tooltip',
            run: () => {
              render(<TreeBuilder {...defaultProps} />);
              expect(screen.getByText('Add main point')).toHaveAttribute('title', 'Add the first main point');
            }
          }
        ],
        { afterEachScenario: cleanup }
      );
    });
  });
});
