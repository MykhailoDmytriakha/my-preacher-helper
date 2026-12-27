import { TableKit } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from 'tiptap-markdown';

import { MarkdownSourcePaste } from '@/utils/markdownPaste';

import { LineBulletList, LineOrderedList } from './listToggle';
import { MarkdownCodeBlock } from './markdownCodeBlock';
import { MarkdownLineIndent } from './markdownLineIndent';
import { MarkdownLineKeys } from './markdownLineKeys';
import { MarkdownListItem } from './markdownListItem';
import { MarkdownBlockComment, MarkdownImage, MarkdownInlineComment, MarkdownNonTextBoundaries } from './markdownNonText';
import { MarkdownRangeEnter } from './markdownRangeEnter';
import { MarkdownSourceKeeper } from './markdownSourceKeeper';
import { MarkdownTable } from './markdownTable';

/** What the rich Markdown editor is made of, apart from its placeholder — one list for the editor and its tests. */
export function richMarkdownExtensions() {
    return [
        // The code block comes separately: its Markdown fence must outgrow the backticks inside.
        StarterKit.configure({ codeBlock: false, listItem: false, bulletList: false, orderedList: false }),
        LineBulletList,
        LineOrderedList,
        MarkdownCodeBlock,
        MarkdownListItem,
        MarkdownImage,
        MarkdownBlockComment,
        MarkdownInlineComment,
        MarkdownNonTextBoundaries,
        MarkdownRangeEnter,
        TableKit.configure({ table: false }),
        MarkdownTable,
        // transformPastedText: parse pasted plain-text markdown (e.g. **bold**, # heading)
        // into real formatting instead of inserting literal characters. Only affects
        // text/plain pastes — rich HTML pastes and "paste as plain text" (Ctrl+Shift+V)
        // are left untouched by tiptap-markdown's clipboardTextParser guard.
        Markdown.configure({ transformPastedText: true }),
        // The line above only covers plain-text-only clipboards. Markdown copied from a chat
        // code block or a source editor also carries a text/html flavour, which makes
        // ProseMirror skip tiptap-markdown entirely — this extension covers that case.
        MarkdownSourcePaste,
        MarkdownLineIndent,
        MarkdownLineKeys,
        // Last: it wraps the parser and serializer that `Markdown` creates.
        MarkdownSourceKeeper,
    ];
}
