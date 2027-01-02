import type { Node as ProseMirrorNode } from '@milkdown/prose/model';
import type { EditorView, NodeView } from '@milkdown/prose/view';

const MERMAID_LANG = 'mermaid';

const CODE_LANGUAGES: Array<{ value: string; label: string }> = [
  { value: '', label: 'Plain text' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'tsx', label: 'TSX' },
  { value: 'jsx', label: 'JSX' },
  { value: 'python', label: 'Python' },
  { value: 'bash', label: 'Bash' },
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'sql', label: 'SQL' },
  { value: 'html', label: 'HTML' },
  { value: 'css', label: 'CSS' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'go', label: 'Go' },
  { value: 'rust', label: 'Rust' },
  { value: 'mermaid', label: 'Mermaid' },
];

function ensureLanguageOption(select: HTMLSelectElement, lang: string) {
  if (!lang) return;
  const exists = Array.from(select.options).some((opt) => opt.value === lang);
  if (!exists) {
    const opt = document.createElement('option');
    opt.value = lang;
    opt.textContent = lang;
    select.appendChild(opt);
  }
}

type MermaidTheme = 'dark' | 'default';

let lastMermaidTheme: MermaidTheme | null = null;
let mermaidLoader: Promise<typeof import('mermaid').default> | null = null;
let mermaidIdCounter = 0;

function getMermaidTheme(): MermaidTheme {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'default';
}

async function loadMermaid() {
  if (!mermaidLoader) {
    mermaidLoader = import('mermaid').then((mod) => mod.default);
  }
  const m = await mermaidLoader;
  const theme = getMermaidTheme();
  if (lastMermaidTheme !== theme) {
    m.initialize({
      startOnLoad: false,
      theme,
      securityLevel: 'strict',
    });
    lastMermaidTheme = theme;
  }
  return m;
}

function parseSvg(svg: string): SVGElement | null {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (!(root instanceof SVGElement)) return null;
  return root;
}

function preventEditorFocus(event: Event) {
  event.preventDefault();
  event.stopPropagation();
}

export function createCodeBlockNodeView(
  initialNode: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined
): NodeView {
  let currentNode = initialNode;
  const initialLang = (initialNode.attrs.language as string) || '';

  const dom = document.createElement('div');
  dom.className = 'milkdown-code-block';

  const pre = document.createElement('pre');
  const code = document.createElement('code');
  pre.appendChild(code);

  const applyLanguageAttr = (lang: string) => {
    if (lang) pre.dataset.language = lang;
    else delete pre.dataset.language;
  };
  applyLanguageAttr(initialLang);

  if (initialLang !== MERMAID_LANG) {
    dom.classList.add('milkdown-code-standard');

    const toolbar = document.createElement('div');
    toolbar.className = 'milkdown-code-toolbar';
    toolbar.contentEditable = 'false';

    const langSelect = document.createElement('select');
    langSelect.className = 'milkdown-code-lang-select';
    langSelect.setAttribute('aria-label', 'Code language');
    for (const optionDef of CODE_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = optionDef.value;
      opt.textContent = optionDef.label;
      langSelect.appendChild(opt);
    }
    ensureLanguageOption(langSelect, initialLang);
    langSelect.value = initialLang;
    langSelect.disabled = !view.editable;

    const handleLangChange = () => {
      if (!view.editable) return;
      const pos = getPos();
      if (typeof pos !== 'number') return;
      const node = view.state.doc.nodeAt(pos);
      if (!node) return;
      const nextLang = langSelect.value;
      view.dispatch(
        view.state.tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          language: nextLang,
        })
      );
    };

    langSelect.addEventListener('change', handleLangChange);
    toolbar.appendChild(langSelect);

    dom.appendChild(toolbar);
    dom.appendChild(pre);

    return {
      dom,
      contentDOM: code,
      update(newNode) {
        if (newNode.type !== currentNode.type) return false;
        const newLang = (newNode.attrs.language as string) || '';
        if (newLang === MERMAID_LANG) return false;
        currentNode = newNode;
        applyLanguageAttr(newLang);
        ensureLanguageOption(langSelect, newLang);
        if (langSelect.value !== newLang) {
          langSelect.value = newLang;
        }
        langSelect.disabled = !view.editable;
        return true;
      },
      stopEvent(event) {
        return toolbar.contains(event.target as Node);
      },
      ignoreMutation(mutation) {
        return toolbar.contains(mutation.target);
      },
      destroy() {
        langSelect.removeEventListener('change', handleLangChange);
      },
    };
  }

  dom.classList.add('milkdown-mermaid-block', 'mermaid-mode-rendered');
  let mode: 'rendered' | 'source' = 'rendered';
  let renderToken = 0;
  let menuOpen = false;

  const toolbar = document.createElement('div');
  toolbar.className = 'milkdown-mermaid-toolbar';
  toolbar.contentEditable = 'false';

  const label = document.createElement('span');
  label.className = 'milkdown-mermaid-label';
  label.textContent = 'Mermaid';
  toolbar.appendChild(label);

  const actions = document.createElement('div');
  actions.className = 'milkdown-mermaid-actions';
  toolbar.appendChild(actions);

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'milkdown-mermaid-toggle';
  toggleBtn.textContent = 'Render';
  actions.appendChild(toggleBtn);

  // Three-dots menu
  const menuWrap = document.createElement('div');
  menuWrap.className = 'milkdown-mermaid-menu';
  actions.appendChild(menuWrap);

  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'milkdown-mermaid-menu-button';
  menuBtn.setAttribute('aria-label', 'More options');
  menuBtn.textContent = '⋯'; // ⋯
  menuWrap.appendChild(menuBtn);

  const menuPopup = document.createElement('div');
  menuPopup.className = 'milkdown-mermaid-menu-popup';
  menuPopup.contentEditable = 'false';
  menuWrap.appendChild(menuPopup);

  const removeItem = document.createElement('button');
  removeItem.type = 'button';
  removeItem.className = 'milkdown-mermaid-menu-item';
  removeItem.textContent = 'Remove block';
  menuPopup.appendChild(removeItem);

  const preview = document.createElement('div');
  preview.className = 'milkdown-mermaid-preview';
  preview.contentEditable = 'false';

  const svgWrap = document.createElement('div');
  svgWrap.className = 'milkdown-mermaid-svg';
  preview.appendChild(svgWrap);

  const errorEl = document.createElement('pre');
  errorEl.className = 'milkdown-mermaid-error';
  preview.appendChild(errorEl);

  dom.appendChild(toolbar);
  dom.appendChild(pre);
  dom.appendChild(preview);

  function clearChildren(parent: Element) {
    while (parent.firstChild) parent.removeChild(parent.firstChild);
  }

  async function renderDiagram() {
    const token = ++renderToken;
    const source = currentNode.textContent || '';
    errorEl.textContent = '';
    clearChildren(svgWrap);
    svgWrap.textContent = 'Rendering diagram…';

    if (!source.trim()) {
      svgWrap.textContent = 'Empty diagram — switch to source to add code.';
      return;
    }

    try {
      const mermaid = await loadMermaid();
      if (token !== renderToken) return;
      const id = `nogaps-mermaid-${++mermaidIdCounter}`;
      const { svg } = await mermaid.render(id, source);
      if (token !== renderToken) return;
      const svgEl = parseSvg(svg);
      clearChildren(svgWrap);
      if (svgEl) {
        svgWrap.appendChild(svgEl);
      } else {
        errorEl.textContent = 'Failed to parse diagram output';
      }
    } catch (err) {
      if (token !== renderToken) return;
      clearChildren(svgWrap);
      const message =
        err instanceof Error ? err.message : 'Failed to render diagram';
      errorEl.textContent = message;
    }
  }

  function applyMode() {
    dom.classList.toggle('mermaid-mode-rendered', mode === 'rendered');
    dom.classList.toggle('mermaid-mode-source', mode === 'source');
    toggleBtn.textContent = mode === 'rendered' ? 'View source' : 'Render';
    if (mode === 'rendered') renderDiagram();
  }

  function setMenuOpen(open: boolean) {
    const nextOpen = open && view.editable;
    menuOpen = nextOpen;
    menuWrap.classList.toggle('open', nextOpen);
  }

  function syncEditableState() {
    const isEditable = view.editable;
    menuWrap.hidden = !isEditable;
    menuWrap.style.display = isEditable ? '' : 'none';
    menuBtn.disabled = !isEditable;
    if (!isEditable && menuOpen) {
      setMenuOpen(false);
    }
  }

  function handleOutsidePointerDown(event: PointerEvent) {
    if (!menuOpen) return;
    if (!menuWrap.contains(event.target as Node)) {
      setMenuOpen(false);
    }
  }

  function handleEscapeKey(event: KeyboardEvent) {
    if (!menuOpen || event.key !== 'Escape') return;
    setMenuOpen(false);
  }

  function removeBlock() {
    if (!view.editable) return;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const node = view.state.doc.nodeAt(pos);
    if (!node) return;
    view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
  }

  // Toggle (Render / View source)
  toggleBtn.addEventListener('mousedown', preventEditorFocus);
  toggleBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    mode = mode === 'rendered' ? 'source' : 'rendered';
    applyMode();
  });

  // Three-dots menu open/close
  menuBtn.addEventListener('mousedown', preventEditorFocus);
  menuBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!view.editable) return;
    setMenuOpen(!menuOpen);
  });

  // Remove block
  removeItem.addEventListener('mousedown', preventEditorFocus);
  removeItem.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    setMenuOpen(false);
    if (!view.editable) return;
    removeBlock();
  });

  document.addEventListener('pointerdown', handleOutsidePointerDown, true);
  document.addEventListener('keydown', handleEscapeKey);

  const colorSchemeQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
  const handleColorSchemeChange = () => {
    if (mode === 'rendered') {
      void renderDiagram();
    }
  };
  colorSchemeQuery?.addEventListener('change', handleColorSchemeChange);

  syncEditableState();
  applyMode();

  return {
    dom,
    contentDOM: code,
    update(newNode) {
      if (newNode.type !== currentNode.type) return false;
      const newLang = (newNode.attrs.language as string) || '';
      if (newLang !== MERMAID_LANG) return false;
      currentNode = newNode;
      syncEditableState();
      if (mode === 'rendered') renderDiagram();
      return true;
    },
    stopEvent(event) {
      return toolbar.contains(event.target as Node);
    },
    ignoreMutation(mutation) {
      // Class toggles on the wrapper (source/rendered mode) must not trigger
      // a ProseMirror re-parse — that would destroy the node view and reset
      // the mode back to source.
      if (mutation.type === 'attributes' && mutation.target === dom) {
        return true;
      }
      return (
        preview.contains(mutation.target) || toolbar.contains(mutation.target)
      );
    },
    destroy() {
      document.removeEventListener(
        'pointerdown',
        handleOutsidePointerDown,
        true
      );
      document.removeEventListener('keydown', handleEscapeKey);
      colorSchemeQuery?.removeEventListener('change', handleColorSchemeChange);
    },
  };
}
