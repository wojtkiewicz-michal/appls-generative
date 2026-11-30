// Code editor (CodeMirror 6), styled to match the app.
import { basicSetup } from "codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { indentWithTab } from "@codemirror/commands";

const theme = EditorView.theme(
  {
    "&": { color: "#B9B5AD", backgroundColor: "#141414", height: "100%", fontSize: "12.5px" },
    ".cm-content": { fontFamily: "'Geist Mono', ui-monospace, monospace", caretColor: "#ECE9E3", padding: "14px 0" },
    ".cm-scroller": { fontFamily: "'Geist Mono', ui-monospace, monospace", lineHeight: "20px" },
    ".cm-gutters": { backgroundColor: "#141414", color: "#6f6b65", border: "none" },
    ".cm-activeLine": { backgroundColor: "#1a1a1a" },
    ".cm-activeLineGutter": { backgroundColor: "#1a1a1a", color: "#A29E96" },
    "&.cm-focused .cm-cursor": { borderLeftColor: "#ECE9E3" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "#33312d !important" },
    ".cm-tooltip": { backgroundColor: "#1f1f1f", border: "1px solid #333", color: "#ECE9E3" },
    ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "#ECE9E3", color: "#0f0f0f" },
    ".cm-matchingBracket": { backgroundColor: "#2a2a2a", outline: "none" },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.moduleKeyword, t.controlKeyword, t.definitionKeyword], color: "#ECE9E3", fontWeight: "500" },
  { tag: [t.string, t.number, t.bool, t.null], color: "#D9CFBE" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#8E8A83", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "#E2DDD3" },
  { tag: [t.typeName, t.className], color: "#C9C4BA" },
  { tag: [t.operator, t.punctuation, t.bracket], color: "#8E8A83" },
]);

export function createEditor(parent: HTMLElement, doc: string, onChange: (code: string) => void): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        javascript({ typescript: true }),
        theme,
        syntaxHighlighting(highlight),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChange(u.state.doc.toString());
        }),
      ],
    }),
  });
}

export function setCode(view: EditorView, code: string) {
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code } });
}
