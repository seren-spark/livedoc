import { configureStore } from '@reduxjs/toolkit';
import { TableKit } from '@tiptap/extension-table';
import { Markdown } from '@tiptap/markdown';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import DocumentAgentPanel from '@/components/Knowledge/DocumentAgentPanel';
import { AuthProvider } from '@/contexts/authContext';

const store = configureStore({ reducer: { user: (state = { isLogin: true }) => state } });
const identity = { kind: 'unsaved', local_id: 'portfolio' } as const;
const content = '原始说明。\n\n```ts\nconst value = 1;\n```\n\n| 字段 | 值 |\n| --- | --- |\n| A | 1 |';

function EditorFixture() {
  const [open, setOpen] = useState(true);
  const editor = useEditor({ extensions: [StarterKit, Markdown, TableKit], content, contentType: 'markdown' });
  if (editor) Object.assign(window, { portfolioEditor: editor });
  return (
    <>
      <header>
        <button type="button" onClick={() => setOpen(true)}>文档助手</button>
        <button type="button" onClick={() => editor?.commands.undo()}>撤销正文修改</button>
      </header>
      <EditorContent editor={editor} />
      <DocumentAgentPanel editor={editor} title="技术方案评审" identity={identity} open={open}
        onClose={() => setOpen(false)} onRequireLogin={() => { throw new Error('Expected fixture authentication'); }} />
    </>
  );
}

sessionStorage.setItem('token', 'browser-fixture');
createRoot(document.getElementById('root')!).render(
  <Provider store={store}><AuthProvider><MemoryRouter><EditorFixture /></MemoryRouter></AuthProvider></Provider>,
);
