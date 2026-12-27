import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';

describe('Kompatibilität der Dokumenteditor-Pakete', () => {
  it('registriert die tatsächlich verwendeten Formatierungen und Rückgängig-Befehle', () => {
    const editor = new Editor({ extensions: [StarterKit], content: '<p>Prüftext</p>' });
    try {
      editor.commands.selectAll();
      expect(editor.chain().toggleBold().run()).toBe(true);
      expect(editor.getHTML()).toContain('<strong>Prüftext</strong>');
      expect(editor.chain().toggleItalic().run()).toBe(true);
      expect(editor.getHTML()).toContain('<em>');
      expect(editor.chain().toggleHeading({ level: 2 }).run()).toBe(true);
      expect(editor.getHTML()).toContain('<h2>');
      expect(editor.chain().toggleBulletList().run()).toBe(true);
      expect(editor.getHTML()).toContain('<ul>');
      expect(editor.chain().toggleOrderedList().run()).toBe(true);
      expect(editor.getHTML()).toContain('<ol>');
      expect(editor.chain().toggleBlockquote().run()).toBe(true);
      expect(editor.getHTML()).toContain('<blockquote>');
      expect(editor.chain().undo().run()).toBe(true);
      expect(editor.getHTML()).not.toContain('<blockquote>');
      expect(editor.chain().redo().run()).toBe(true);
      expect(editor.getHTML()).toContain('<blockquote>');
    } finally {
      editor.destroy();
    }
  });
});