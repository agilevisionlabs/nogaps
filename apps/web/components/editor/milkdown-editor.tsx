'use client';

import React, {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Milkdown,
  MilkdownProvider,
  useEditor,
  useInstance,
} from '@milkdown/react';
import {
  Editor,
  EditorStatus,
  commandsCtx,
  defaultValueCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  nodeViewCtx,
  rootCtx,
  serializerCtx,
} from '@milkdown/core';
import {
  bulletListSchema,
  commonmark,
  createCodeBlockCommand,
  imageAttr,
  insertHrCommand,
  linkAttr,
  linkSchema,
  listItemSchema,
  orderedListSchema,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/preset-commonmark';
import { gfm, insertTableCommand } from '@milkdown/preset-gfm';
import { collab, collabServiceCtx } from '@milkdown/plugin-collab';
import { history } from '@milkdown/plugin-history';
import { clipboard } from '@milkdown/plugin-clipboard';
import { listener, listenerCtx } from '@milkdown/plugin-listener';
import { formatTrpcError } from '@/lib/format-error';
import { toast } from '@/lib/toast-store';
import { SlashProvider, slashFactory } from '@milkdown/plugin-slash';
import { upload, uploadConfig } from '@milkdown/plugin-upload';
import { $prose } from '@milkdown/utils';
import { lift } from '@milkdown/prose/commands';
import { keymap } from '@milkdown/prose/keymap';
import {
  type EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
} from '@milkdown/prose/state';
import * as Y from 'yjs';

import {
  buildMarkdownImageTitle,
  DEFAULT_MARKDOWN_IMAGE_PRESENTATION,
  type MarkdownImageAlignment,
  getMarkdownImageClassNames,
  type MarkdownImagePresentation,
  type MarkdownImageSize,
  parseMarkdownImageTitle,
} from '@nogaps/markdown/src/image-presentation';

import { useParams, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { useCollabUrl } from '@/components/runtime-config';
import {
  resolveFromPage,
  rewriteAttachmentMarkdownInbound,
  rewriteAttachmentMarkdownOutbound,
  stripPageLinkQuery,
} from '@/lib/portable-paths';
import { PageLinkPicker } from './page-link-picker';
import { createCodeBlockNodeView } from './code-block-node-view';
import { TableHoverControls } from './table-hover-controls';
import {
  clampSlashIndex,
  computeAnchoredOverlayPosition,
  stepSlashIndex,
  type OverlayPlacement,
  type OverlayRect,
  type OverlaySize,
} from './overlay-positioning';
import {
  inlineLinkInputRule,
  redundantListMarkerInputRule,
  sanitizeLinkHref,
} from './markdown-input-rules';
import {
  HocuspocusWsProvider,
  REMOTE_ORIGIN,
  type CollabConnectionStatus,
  type CollabPeer,
} from './collab-provider';
import {
  areFormattingStatesEqual,
  readEditorFormattingState,
  type EditorFormattingState,
} from './formatting-state';

import './editor-styles.css';

const nogapsSlash = slashFactory('nogaps');
const pageLinkTriggerKey = new PluginKey('nogaps-page-link-trigger');
const docOriginTrackerKey = new PluginKey('nogaps-doc-origin-tracker');
const imageClickPluginKey = new PluginKey('nogaps-image-click');
const formattingStateSyncKey = new PluginKey('nogaps-formatting-state-sync');
const linkShortcutKey = new PluginKey('nogaps-link-shortcut');

const blockquoteExitKeymap = $prose(() =>
  keymap({
    Enter: (state, dispatch) => {
      const { selection } = state;
      if (!selection.empty) return false;
      const { $from } = selection;
      if (
        $from.parent.type.name === 'paragraph' &&
        $from.parent.content.size === 0 &&
        $from.depth >= 2 &&
        $from.node($from.depth - 1).type.name === 'blockquote'
      ) {
        return lift(state, dispatch);
      }
      return false;
    },
  })
);
const IMAGE_MIME_PREFIX = 'image/';
const SLASH_QUERY_RE = /(?:^|\s)\/([a-z0-9-]*)$/i;

type SlashCommandId =
  | 'bullet-list'
  | 'code-block'
  | 'divider'
  | 'h2'
  | 'h3'
  | 'image'
  | 'mermaid'
  | 'numbered-list'
  | 'page'
  | 'quote'
  | 'table';

interface SlashCommandDefinition {
  aliases: string[];
  description: string;
  id: SlashCommandId;
  title: string;
}

interface UploadedImage {
  alt: string;
  src: string;
  title: string;
}

const DEFAULT_IMAGE_TOOLBAR_SIZE: OverlaySize = {
  width: 420,
  height: 48,
};

interface SelectedImageState {
  align: MarkdownImageAlignment;
  alt: string;
  anchorRect: OverlayRect;
  pos: number;
  size: MarkdownImageSize;
  top: number;
  left: number;
  placement: OverlayPlacement;
}

function getImageToolbarPosition(
  element: HTMLElement,
  toolbarSize: OverlaySize = DEFAULT_IMAGE_TOOLBAR_SIZE
): {
  anchorRect: OverlayRect;
  left: number;
  top: number;
  placement: OverlayPlacement;
} {
  const rect = element.getBoundingClientRect();
  const anchorRect: OverlayRect = {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
  };
  const positioned = computeAnchoredOverlayPosition(anchorRect, toolbarSize, {
    preferredPlacement: 'top',
    align: 'center',
    offset: 8,
    margin: 12,
  });
  return {
    anchorRect,
    ...positioned,
  };
}

function getResolvedImagePresentation(title: string): {
  presentation: MarkdownImagePresentation;
  title: string;
} {
  const parsed = parseMarkdownImageTitle(title);
  return {
    presentation: parsed.presentation ?? DEFAULT_MARKDOWN_IMAGE_PRESENTATION,
    title: parsed.title,
  };
}

function getSelectedImageElement(
  view: any,
  pos: number
): HTMLImageElement | null {
  const domNode = view.nodeDOM(pos);
  if (domNode instanceof HTMLImageElement) {
    return domNode;
  }

  if (domNode instanceof HTMLElement) {
    const nestedImage = domNode.querySelector('img');
    return nestedImage instanceof HTMLImageElement ? nestedImage : null;
  }

  return null;
}

function getSelectedImagePosition(
  view: any,
  pos: number,
  element: HTMLImageElement | null,
  toolbarSize: OverlaySize = DEFAULT_IMAGE_TOOLBAR_SIZE
) {
  if (element) {
    return getImageToolbarPosition(element, toolbarSize);
  }

  const coords = view.coordsAtPos(pos);
  const anchorRect: OverlayRect = {
    top: coords.top,
    left: coords.left,
    right: coords.right,
    bottom: coords.bottom,
  };
  const positioned = computeAnchoredOverlayPosition(anchorRect, toolbarSize, {
    preferredPlacement: 'top',
    align: 'center',
    offset: 8,
    margin: 12,
  });
  return {
    anchorRect,
    ...positioned,
  };
}

function isImageNodeSelection(selection: unknown): boolean {
  if (!selection || typeof selection !== 'object') {
    return false;
  }
  if (selection instanceof NodeSelection) {
    return selection.node.type.name === 'image';
  }
  const selNode = (selection as { node?: { type?: { name?: string } } }).node;
  return selNode?.type?.name === 'image';
}

const SLASH_COMMANDS: SlashCommandDefinition[] = [
  {
    id: 'image',
    title: 'Image',
    description: 'Upload from your device',
    aliases: ['photo', 'picture', 'upload'],
  },
  {
    id: 'page',
    title: 'Link to Page',
    description: 'Insert a link to another page',
    aliases: ['link', 'mention', 'ref', 'reference'],
  },
  {
    id: 'h2',
    title: 'Heading 2',
    description: 'Large section heading',
    aliases: ['heading', 'title'],
  },
  {
    id: 'h3',
    title: 'Heading 3',
    description: 'Medium section heading',
    aliases: ['subheading'],
  },
  {
    id: 'bullet-list',
    title: 'Bullet List',
    description: 'Create a bulleted list',
    aliases: ['list', 'bullets', 'unordered'],
  },
  {
    id: 'numbered-list',
    title: 'Numbered List',
    description: 'Create an ordered list',
    aliases: ['ordered', 'numbers'],
  },
  {
    id: 'quote',
    title: 'Quote',
    description: 'Highlight quoted text',
    aliases: ['blockquote', 'callout'],
  },
  {
    id: 'code-block',
    title: 'Code Block',
    description: 'Insert a fenced code block',
    aliases: ['code', 'snippet'],
  },
  {
    id: 'divider',
    title: 'Divider',
    description: 'Separate sections with a rule',
    aliases: ['hr', 'rule', 'line'],
  },
  {
    id: 'table',
    title: 'Table',
    description: 'Insert a 3x3 table',
    aliases: ['grid', 'rows', 'columns'],
  },
  {
    id: 'mermaid',
    title: 'Mermaid Diagram',
    description: 'Insert a mermaid diagram (toggle source/rendered)',
    aliases: ['diagram', 'chart', 'flow', 'graph'],
  },
];

const IMAGE_SIZE_OPTIONS: Array<{ label: string; value: MarkdownImageSize }> = [
  { label: 'Small', value: 'small' },
  { label: 'Medium', value: 'medium' },
  { label: 'Large', value: 'large' },
];

const IMAGE_ALIGNMENT_OPTIONS: Array<{
  label: string;
  value: MarkdownImageAlignment;
}> = [
  { label: 'Left', value: 'left' },
  { label: 'Center', value: 'center' },
  { label: 'Right', value: 'right' },
];

function getSlashMatch(text: string | undefined): { query: string } | null {
  if (!text) return null;

  const match = SLASH_QUERY_RE.exec(text);
  if (!match) return null;

  return {
    query: (match[1] ?? '').toLowerCase(),
  };
}

function filterSlashCommands(
  query: string,
  allowPageContext: boolean
): SlashCommandDefinition[] {
  const normalized = query.trim().toLowerCase();

  return SLASH_COMMANDS.filter((command) => {
    if (
      !allowPageContext &&
      (command.id === 'image' || command.id === 'page')
    ) {
      return false;
    }

    if (!normalized) {
      return true;
    }

    const haystack = [command.title, command.description, ...command.aliases]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalized);
  });
}

function getPlainTextBeforeCursor(view: any): string | undefined {
  const { selection } = view.state;
  if (!selection.empty) {
    return undefined;
  }

  return selection.$from.parent.textBetween(
    Math.max(0, selection.$from.parentOffset - 500),
    selection.$from.parentOffset,
    undefined,
    '\uFFFC'
  );
}

async function getUploadError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body?.error) {
      return body.error;
    }
  } catch {
    // Fall through to the generic message below.
  }

  return `Upload failed with status ${response.status}`;
}

export interface MilkdownEditorPageContext {
  workspaceId: string;
  pageId: string;
  /** Workspace-relative .md path of the page being edited. */
  filePath: string;
}

export interface MilkdownEditorHandle {
  getEditor: () => Editor | undefined;
  /** Synchronously serializes the live document and rewrites attachment URLs outbound. */
  getMarkdown: () => string | null;
  /** Opens the image file picker at the current editor selection. */
  openImagePicker: () => void;
  /** Opens the workspace page link picker anchored at the current editor selection. */
  openPageLinkPicker: () => void;
}

export interface MilkdownEditorProps {
  content: string;
  onChange?: (markdown: string, meta?: { isRemote?: boolean }) => void;
  /** Lightweight notification fired on ProseMirror doc changes without serializing markdown. */
  onDirty?: (meta: { isRemote: boolean }) => void;
  editable?: boolean;
  className?: string;
  onEditorReady?: (getInstance: () => any) => void;
  editorHandleRef?: React.RefObject<MilkdownEditorHandle | null>;
  onFormattingStateChange?: (state: EditorFormattingState) => void;
  onOpenLinkPopover?: () => void;
  onCollabStatusChange?: (status: CollabConnectionStatus) => void;
  onCollabPeersChange?: (peers: CollabPeer[]) => void;
  onCollabAuthError?: (message: string) => void;
  onCollabReconnectReady?: (reconnect: (() => void) | null) => void;
  onDocReset?: () => void;
  /**
   * Page identity used for uploads + rewriting workspace-relative
   * attachment refs into browser-fetchable URLs at render time.
   */
  pageContext?: MilkdownEditorPageContext;
}

function buildAttachmentSrcFromFilePath(
  attachmentFilePath: string,
  workspaceId: string
): string {
  const params = new URLSearchParams({
    workspaceId,
    path: attachmentFilePath,
  });
  return `/api/attachments/by-path?${params.toString()}`;
}

function MilkdownEditorInner({
  content,
  onChange,
  onDirty,
  editable = true,
  onEditorReady,
  editorHandleRef,
  onFormattingStateChange,
  onOpenLinkPopover,
  onCollabStatusChange,
  onCollabPeersChange,
  onCollabAuthError,
  onCollabReconnectReady,
  onDocReset,
  pageContext,
}: MilkdownEditorProps) {
  const onChangeRef = useRef(onChange);
  const onDirtyRef = useRef(onDirty);
  const pageContextRef = useRef(pageContext);
  const onFormattingStateChangeRef = useRef(onFormattingStateChange);
  const onOpenLinkPopoverRef = useRef(onOpenLinkPopover);
  const lastFormattingStateRef = useRef<EditorFormattingState | null>(null);
  const onCollabStatusChangeRef = useRef(onCollabStatusChange);
  const onCollabPeersChangeRef = useRef(onCollabPeersChange);
  const onCollabAuthErrorRef = useRef(onCollabAuthError);
  const onCollabReconnectReadyRef = useRef(onCollabReconnectReady);
  const onDocResetRef = useRef(onDocReset);
  const pendingInsertPosRef = useRef<number | null>(null);
  const slashQueryRef = useRef('');
  const selectedSlashIndexRef = useRef(0);
  const filteredSlashCommandsRef = useRef<SlashCommandDefinition[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageSelectionRafRef = useRef<number | null>(null);
  const selectedImageRef = useRef<SelectedImageState | null>(null);
  const remoteApplyDepthRef = useRef(0);
  const hasLocalEditRef = useRef(false);
  const hasConnectedCollabOnceRef = useRef(false);
  const latestInboundContentRef = useRef<string>(
    pageContext
      ? rewriteAttachmentMarkdownInbound(content, {
          workspaceId: pageContext.workspaceId,
          pageFilePath: pageContext.filePath,
        })
      : content
  );

  const [selectedImage, setSelectedImageState] =
    useState<SelectedImageState | null>(null);
  const floatingAltInputId = useId();
  const setSelectedImage = useCallback((next: SelectedImageState | null) => {
    if (next === null && selectedImageRef.current === null) {
      return;
    }
    selectedImageRef.current = next;
    setSelectedImageState(next);
  }, []);
  const [slashQuery, setSlashQuery] = useState('');
  const [selectedSlashIndex, setSelectedSlashIndex] = useState(0);
  const [pageLinkPicker, setPageLinkPicker] = useState<{
    insertPos: number;
    left: number;
    top: number;
  } | null>(null);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onDirtyRef.current = onDirty;
  }, [onDirty]);

  useEffect(() => {
    pageContextRef.current = pageContext;
  }, [pageContext]);

  useEffect(() => {
    onFormattingStateChangeRef.current = onFormattingStateChange;
  }, [onFormattingStateChange]);

  useEffect(() => {
    onOpenLinkPopoverRef.current = onOpenLinkPopover;
  }, [onOpenLinkPopover]);

  useEffect(() => {
    onCollabStatusChangeRef.current = onCollabStatusChange;
  }, [onCollabStatusChange]);

  useEffect(() => {
    onCollabPeersChangeRef.current = onCollabPeersChange;
  }, [onCollabPeersChange]);

  useEffect(() => {
    onCollabAuthErrorRef.current = onCollabAuthError;
  }, [onCollabAuthError]);

  useEffect(() => {
    onCollabReconnectReadyRef.current = onCollabReconnectReady;
  }, [onCollabReconnectReady]);

  useEffect(() => {
    onDocResetRef.current = onDocReset;
  }, [onDocReset]);

  const latestCreatedEditorRef = useRef<Editor | null>(null);
  const activeEditorRef = useRef<Editor | null>(null);
  const [activeEditor, setActiveEditor] = useState<Editor | null>(null);
  const [, getInstance] = useInstance();
  const getLiveEditor = useCallback(
    () => activeEditorRef.current ?? getInstance(),
    [getInstance]
  );

  const getMarkdown = useCallback((): string | null => {
    const editor = getLiveEditor();
    if (!editor || editor.status !== EditorStatus.Created) {
      return null;
    }
    let portable: string | null = null;
    try {
      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const serialize = ctx.get(serializerCtx);
        const markdown = serialize(view.state.doc);
        latestInboundContentRef.current = markdown;
        portable = pageContextRef.current
          ? rewriteAttachmentMarkdownOutbound(markdown, {
              workspaceId: pageContextRef.current.workspaceId,
              pageFilePath: pageContextRef.current.filePath,
            })
          : markdown;
      });
    } catch {
      return null;
    }
    return portable;
  }, [getLiveEditor]);

  useEffect(() => {
    if (activeEditor && onEditorReady) {
      onEditorReady(() => activeEditorRef.current ?? getInstance());
    }
  }, [activeEditor, getInstance, onEditorReady]);

  const slashMenuElement = useMemo(() => {
    if (typeof document === 'undefined') return null;

    const element = document.createElement('div');
    element.className = 'milkdown-slash-menu';
    element.dataset.show = 'false';
    return element;
  }, []);

  const imageToolbarElement = useMemo(() => {
    if (typeof document === 'undefined') return null;

    const element = document.createElement('div');
    element.className = 'milkdown-image-toolbar';
    element.dataset.show = 'false';
    return element;
  }, []);

  useEffect(() => {
    return () => {
      if (imageSelectionRafRef.current !== null) {
        window.cancelAnimationFrame(imageSelectionRafRef.current);
        imageSelectionRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!editable || !imageToolbarElement) {
      imageToolbarElement?.remove();
      return;
    }

    document.body.appendChild(imageToolbarElement);

    return () => {
      imageToolbarElement.remove();
    };
  }, [editable, imageToolbarElement]);

  const collabUrl = useCollabUrl();
  const collabWorkspaceId = pageContext?.workspaceId;
  const collabFilePath = pageContext?.filePath;
  const collabEnabled =
    editable &&
    Boolean(collabWorkspaceId && collabFilePath) &&
    Boolean(collabUrl);

  useEffect(() => {
    latestInboundContentRef.current =
      collabWorkspaceId && collabFilePath
        ? rewriteAttachmentMarkdownInbound(content, {
            workspaceId: collabWorkspaceId,
            pageFilePath: collabFilePath,
          })
        : content;
  }, [content, collabWorkspaceId, collabFilePath]);

  const hasImageUpload =
    editable &&
    Boolean(
      pageContext?.workspaceId && pageContext?.pageId && pageContext?.filePath
    );
  const filteredSlashCommands = useMemo(
    () => filterSlashCommands(slashQuery, hasImageUpload),
    [hasImageUpload, slashQuery]
  );

  const activeSlashIndex = clampSlashIndex(
    selectedSlashIndex,
    filteredSlashCommands.length
  );

  useEffect(() => {
    selectedSlashIndexRef.current = activeSlashIndex;
  }, [activeSlashIndex]);

  useEffect(() => {
    filteredSlashCommandsRef.current = filteredSlashCommands;
  }, [filteredSlashCommands]);

  const insertUploadedImagesRef = useRef<
    (files: readonly File[], insertPos?: number | null) => Promise<void>
  >(async () => {});

  const uploadImages = useCallback(
    async (files: readonly File[]): Promise<UploadedImage[]> => {
      const uploadContext = pageContextRef.current;
      if (!uploadContext) return [];

      const imageFiles = files.filter((file) =>
        file.type.startsWith(IMAGE_MIME_PREFIX)
      );
      if (imageFiles.length === 0) return [];

      const uploadingToastId = toast.loading({
        title:
          imageFiles.length > 1 ? 'Uploading images...' : 'Uploading image...',
        description:
          imageFiles.length === 1
            ? imageFiles[0]?.name
            : `${imageFiles.length} images`,
      });

      try {
        const uploaded = await Promise.all(
          imageFiles.map(async (file) => {
            const formData = new FormData();
            formData.set('file', file);
            formData.set('workspaceId', uploadContext.workspaceId);
            formData.set('pageId', uploadContext.pageId);

            const response = await fetch('/api/attachments/upload', {
              method: 'POST',
              body: formData,
            });

            if (!response.ok) {
              throw new Error(await getUploadError(response));
            }

            const body = (await response.json()) as {
              url: string;
              filePath?: string;
            };
            // Insert the absolute by-path URL so the editor view fetches
            // correctly. The markdown listener converts it back to the
            // workspace-relative form before persisting, so storage stays
            // portable. Falls back to the legacy uuid URL if the upload
            // endpoint omits filePath.
            const src = body.filePath
              ? buildAttachmentSrcFromFilePath(
                  body.filePath,
                  uploadContext.workspaceId
                )
              : body.url;
            return {
              alt: '',
              src,
              title: buildMarkdownImageTitle(
                '',
                DEFAULT_MARKDOWN_IMAGE_PRESENTATION
              ),
            };
          })
        );
        toast.dismiss(uploadingToastId);
        return uploaded;
      } catch (error) {
        toast.dismiss(uploadingToastId);
        const description = formatTrpcError(
          error instanceof Error ? error : undefined,
          'Unable to upload image. Check your connection and try again.'
        );
        toast.error({
          title:
            imageFiles.length > 1
              ? 'Could not upload images'
              : 'Could not upload image',
          description,
          action: {
            label: 'Retry',
            onClick: () => {
              void insertUploadedImagesRef.current(imageFiles, null);
            },
          },
        });
        return [];
      }
    },
    []
  );

  const insertUploadedImages = useCallback(
    async (
      files: readonly File[],
      insertPos: number | null = pendingInsertPosRef.current
    ) => {
      const uploadedImages = await uploadImages(files);
      pendingInsertPosRef.current = null;

      if (uploadedImages.length === 0) {
        return;
      }

      const editor = getLiveEditor();
      if (!editor) {
        return;
      }

      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        view.focus();

        const imageNode = view.state.schema.nodes.image;
        if (!imageNode) {
          toast.error({
            title: 'Could not insert image',
            description: 'Image nodes are not available in the editor schema.',
          });
          return;
        }

        let tr = view.state.tr;
        let cursor =
          typeof insertPos === 'number'
            ? Math.max(0, Math.min(insertPos, view.state.doc.content.size))
            : tr.selection.from;

        if (typeof insertPos !== 'number' && !tr.selection.empty) {
          tr = tr.deleteSelection();
          cursor = tr.selection.from;
        }

        uploadedImages.forEach((image) => {
          const node = imageNode.create(image);
          tr = tr.insert(cursor, node);
          cursor += node.nodeSize;
        });

        view.dispatch(tr.scrollIntoView());
      });
    },
    [getLiveEditor, uploadImages]
  );

  useEffect(() => {
    insertUploadedImagesRef.current = insertUploadedImages;
  }, [insertUploadedImages]);

  const openImagePicker = useCallback((insertPos?: number) => {
    pendingInsertPosRef.current =
      typeof insertPos === 'number' ? insertPos : null;

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  }, []);

  const syncSelectedImageStateFromCtx = useCallback(
    (ctx: any) => {
      try {
        const view = ctx.get(editorViewCtx);
        const imageNode = view.state.schema.nodes.image;
        const selection = view.state.selection as {
          from: number;
          node?: { attrs: { alt?: string; title: string }; type: unknown };
        };

        if (
          !imageNode ||
          !selection.node ||
          selection.node.type !== imageNode
        ) {
          setSelectedImage(null);
          return;
        }

        const pos = selection.from;
        const selectedImageElement = getSelectedImageElement(view, pos);
        const resolved = getResolvedImagePresentation(
          selection.node.attrs.title
        );
        const position = getSelectedImagePosition(
          view,
          pos,
          selectedImageElement
        );

        setSelectedImage({
          pos,
          size: resolved.presentation.size,
          align: resolved.presentation.align,
          alt:
            typeof selection.node.attrs.alt === 'string'
              ? selection.node.attrs.alt
              : '',
          anchorRect: position.anchorRect,
          top: position.top,
          left: position.left,
          placement: position.placement,
        });
      } catch {
        // Editor may have unmounted before animation frame fired
      }
    },
    [setSelectedImage]
  );

  const syncSelectedImageState = useCallback(() => {
    const editor = getLiveEditor();
    if (!editor) {
      setSelectedImage(null);
      return;
    }

    editor.action((ctx: any) => {
      syncSelectedImageStateFromCtx(ctx);
    });
  }, [getLiveEditor, setSelectedImage, syncSelectedImageStateFromCtx]);

  const emitFormattingState = useCallback((state: EditorState) => {
    const callback = onFormattingStateChangeRef.current;
    if (!callback) return;
    const next = readEditorFormattingState(state);
    const prev = lastFormattingStateRef.current;
    if (prev && areFormattingStatesEqual(prev, next)) {
      return;
    }
    lastFormattingStateRef.current = next;
    callback(next);
  }, []);

  const syncFormattingStateFromCtx = useCallback(
    (ctx: any) => {
      if (!onFormattingStateChangeRef.current) return;
      queueMicrotask(() => {
        try {
          const view = ctx.get(editorViewCtx);
          emitFormattingState(view.state);
        } catch {
          // Editor may not be mounted yet or may have unmounted
        }
      });
    },
    [emitFormattingState]
  );

  const scheduleImageToolbarSync = useCallback(
    (ctx: any, selectionOverride?: unknown) => {
      let currentSelection = selectionOverride;
      if (currentSelection === undefined) {
        try {
          const view = ctx.get(editorViewCtx);
          currentSelection = view?.state?.selection;
        } catch {
          currentSelection = null;
        }
      }

      const isImg = isImageNodeSelection(currentSelection);
      const hadSelectedImage = selectedImageRef.current !== null;

      if (!isImg && !hadSelectedImage) {
        return;
      }

      if (imageSelectionRafRef.current !== null) {
        window.cancelAnimationFrame(imageSelectionRafRef.current);
        imageSelectionRafRef.current = null;
      }

      if (!isImg) {
        setSelectedImage(null);
        return;
      }

      imageSelectionRafRef.current = window.requestAnimationFrame(() => {
        imageSelectionRafRef.current = null;
        syncSelectedImageStateFromCtx(ctx);
      });
    },
    [setSelectedImage, syncSelectedImageStateFromCtx]
  );

  const isFocusInImageOrFormatToolbar = useCallback((): boolean => {
    if (typeof document === 'undefined') return false;
    const activeEl = document.activeElement;
    if (!(activeEl instanceof HTMLElement)) return false;
    if (imageToolbarElement && imageToolbarElement.contains(activeEl)) {
      return true;
    }
    return Boolean(activeEl.closest('[data-editor-toolbar="true"]'));
  }, [imageToolbarElement]);

  const selectedImageAltKey = selectedImage
    ? `${selectedImage.pos}:${selectedImage.alt}`
    : null;
  const [floatingAltDraftState, setFloatingAltDraftState] = useState<{
    key: string | null;
    value: string;
  } | null>(null);
  const floatingAltDraft =
    floatingAltDraftState?.key === selectedImageAltKey
      ? floatingAltDraftState.value
      : (selectedImage?.alt ?? '');
  const skipNextFloatingAltBlurCommitRef = useRef(false);

  const applySelectedImagePresentation = useCallback(
    (updates: Partial<MarkdownImagePresentation>) => {
      const editor = getLiveEditor();
      if (!editor || !selectedImage) return;

      const preserveToolbarFocus = isFocusInImageOrFormatToolbar();
      const pendingAlt =
        floatingAltDraft !== selectedImage.alt ? floatingAltDraft : undefined;

      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const node = view.state.doc.nodeAt(selectedImage.pos);
        if (!node || node.type.name !== 'image') {
          return;
        }

        const current = getResolvedImagePresentation(node.attrs.title);
        const nextTitle = buildMarkdownImageTitle(current.title, {
          size: updates.size ?? current.presentation.size,
          align: updates.align ?? current.presentation.align,
        });

        if (!preserveToolbarFocus) {
          view.focus();
        }
        const tr = view.state.tr.setNodeMarkup(selectedImage.pos, undefined, {
          ...node.attrs,
          title: nextTitle,
          ...(pendingAlt !== undefined ? { alt: pendingAlt } : {}),
        });
        tr.setSelection(NodeSelection.create(tr.doc, selectedImage.pos));
        view.dispatch(tr.scrollIntoView());
        syncSelectedImageStateFromCtx(ctx);
      });

      window.requestAnimationFrame(syncSelectedImageState);
    },
    [
      floatingAltDraft,
      getLiveEditor,
      isFocusInImageOrFormatToolbar,
      selectedImage,
      syncSelectedImageState,
      syncSelectedImageStateFromCtx,
    ]
  );

  const applySelectedImageAlt = useCallback(
    (alt: string) => {
      const editor = getLiveEditor();
      const currentSelected = selectedImageRef.current;
      if (!editor || !currentSelected || alt === currentSelected.alt) return;

      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const node = view.state.doc.nodeAt(currentSelected.pos);
        if (!node || node.type.name !== 'image') {
          return;
        }
        const existingAlt =
          typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
        if (existingAlt === alt) {
          return;
        }

        const tr = view.state.tr.setNodeMarkup(currentSelected.pos, undefined, {
          ...node.attrs,
          alt,
        });
        if (
          view.state.selection instanceof NodeSelection &&
          view.state.selection.from === currentSelected.pos
        ) {
          tr.setSelection(NodeSelection.create(tr.doc, currentSelected.pos));
        }
        view.dispatch(tr);
        syncSelectedImageStateFromCtx(ctx);
      });
    },
    [getLiveEditor, syncSelectedImageStateFromCtx]
  );

  const focusEditorView = useCallback(() => {
    const editor = getLiveEditor();
    if (!editor) return;
    try {
      editor.action((ctx: any) => {
        ctx.get(editorViewCtx).focus();
      });
    } catch {
      // Ignore if editor unmounted
    }
  }, [getLiveEditor]);

  useLayoutEffect(() => {
    if (!imageToolbarElement) return;

    if (!editable || !selectedImage) {
      imageToolbarElement.dataset.show = 'false';
      delete imageToolbarElement.dataset.placement;
      return;
    }

    imageToolbarElement.dataset.show = 'true';
    const rect = imageToolbarElement.getBoundingClientRect();
    const toolbarSize: OverlaySize = {
      width: rect.width > 0 ? rect.width : DEFAULT_IMAGE_TOOLBAR_SIZE.width,
      height: rect.height > 0 ? rect.height : DEFAULT_IMAGE_TOOLBAR_SIZE.height,
    };
    const positioned = computeAnchoredOverlayPosition(
      selectedImage.anchorRect,
      toolbarSize,
      {
        preferredPlacement: 'top',
        align: 'center',
        offset: 8,
        margin: 12,
      }
    );
    imageToolbarElement.style.left = `${positioned.left}px`;
    imageToolbarElement.style.top = `${positioned.top}px`;
    imageToolbarElement.dataset.placement = positioned.placement;
  }, [editable, imageToolbarElement, selectedImage]);

  useEffect(() => {
    if (!editable || !selectedImage) {
      return;
    }

    const updateToolbarPosition = () => {
      window.requestAnimationFrame(syncSelectedImageState);
    };

    window.addEventListener('resize', updateToolbarPosition);
    window.addEventListener('scroll', updateToolbarPosition, true);

    return () => {
      window.removeEventListener('resize', updateToolbarPosition);
      window.removeEventListener('scroll', updateToolbarPosition, true);
    };
  }, [editable, selectedImage, syncSelectedImageState]);

  const removeSlashQuery = useCallback((view: any): number => {
    const slashMatch = getSlashMatch(getPlainTextBeforeCursor(view));
    if (!slashMatch) {
      return view.state.selection.from;
    }

    const from = view.state.selection.from - (slashMatch.query.length + 1);
    view.dispatch(view.state.tr.delete(from, view.state.selection.from));
    return from;
  }, []);

  const openPageLinkPicker = useCallback((view: any, insertPos: number) => {
    const coords = view.coordsAtPos(insertPos);
    setPageLinkPicker({
      insertPos,
      left: coords.left,
      top: coords.bottom + 4,
    });
  }, []);

  const openPageLinkPickerAtSelection = useCallback(() => {
    const editor = getLiveEditor();
    if (!editor) return;
    try {
      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        openPageLinkPicker(view, view.state.selection.from);
      });
    } catch {
      // Ignore if editor view is not ready
    }
  }, [getLiveEditor, openPageLinkPicker]);

  useEffect(() => {
    if (!editorHandleRef) return;
    editorHandleRef.current = {
      getEditor: getLiveEditor,
      getMarkdown,
      openImagePicker: () => openImagePicker(),
      openPageLinkPicker: openPageLinkPickerAtSelection,
    };
    return () => {
      editorHandleRef.current = null;
    };
  }, [
    editorHandleRef,
    getLiveEditor,
    getMarkdown,
    openImagePicker,
    openPageLinkPickerAtSelection,
  ]);

  const insertPageLink = useCallback(
    (link: { href: string; title: string }) => {
      if (!pageLinkPicker) return;
      const editor = getLiveEditor();
      if (!editor) return;

      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const linkMarkType = view.state.schema.marks.link;
        if (!linkMarkType) {
          return;
        }
        const insertPos = Math.min(
          pageLinkPicker.insertPos,
          view.state.doc.content.size
        );
        const linkMark = linkMarkType.create({
          href: link.href,
          title: null,
        });
        const textNode = view.state.schema.text(link.title || link.href, [
          linkMark,
        ]);
        const tr = view.state.tr.insert(insertPos, textNode);
        view.focus();
        view.dispatch(tr.scrollIntoView());
      });
      setPageLinkPicker(null);
    },
    [getLiveEditor, pageLinkPicker]
  );

  const runSlashCommand = useCallback(
    (commandId: SlashCommandId) => {
      const editor = getLiveEditor();
      if (!editor) return;

      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const commands = ctx.get(commandsCtx);
        const insertPos = removeSlashQuery(view);

        switch (commandId) {
          case 'image':
            window.requestAnimationFrame(() => openImagePicker(insertPos));
            return;
          case 'page':
            window.requestAnimationFrame(() =>
              openPageLinkPicker(view, insertPos)
            );
            return;
          case 'h2':
            commands.call(wrapInHeadingCommand.key, 2);
            return;
          case 'h3':
            commands.call(wrapInHeadingCommand.key, 3);
            return;
          case 'bullet-list':
            commands.call(wrapInBulletListCommand.key);
            return;
          case 'numbered-list':
            commands.call(wrapInOrderedListCommand.key);
            return;
          case 'quote':
            commands.call(wrapInBlockquoteCommand.key);
            return;
          case 'code-block':
            commands.call(createCodeBlockCommand.key, '');
            return;
          case 'divider':
            commands.call(insertHrCommand.key);
            return;
          case 'table':
            commands.call(insertTableCommand.key, { row: 3, col: 3 });
            return;
          case 'mermaid': {
            const state = view.state;
            const $from = state.selection.$from;
            const codeBlockType = state.schema.nodes.code_block;
            const paragraphType = state.schema.nodes.paragraph;
            const defaultMermaid = 'graph TD\n  A[Start] --> B[End]';

            if (!codeBlockType) return;

            const mermaidNode = codeBlockType.create(
              { language: 'mermaid' },
              state.schema.text(defaultMermaid)
            );

            const hasExistingText = $from.parent.textContent.trim().length > 0;
            let tr = state.tr;

            if (hasExistingText) {
              // Insert a fresh Mermaid block after the non-empty block so
              // existing paragraph text is never concatenated into Mermaid syntax.
              const afterBlock = $from.after($from.depth);
              tr = tr.insert(afterBlock, mermaidNode);
              if (paragraphType && afterBlock >= state.doc.content.size) {
                tr = tr.insert(
                  afterBlock + mermaidNode.nodeSize,
                  paragraphType.create()
                );
              }
            } else {
              const blockStart = $from.before($from.depth);
              const blockEnd = $from.after($from.depth);
              tr = tr.replaceWith(blockStart, blockEnd, mermaidNode);
              if (paragraphType && blockEnd >= state.doc.content.size) {
                tr = tr.insert(
                  blockStart + mermaidNode.nodeSize,
                  paragraphType.create()
                );
              }
            }

            view.dispatch(tr.scrollIntoView());
            return;
          }
        }
      });
    },
    [getLiveEditor, openImagePicker, openPageLinkPicker, removeSlashQuery]
  );

  useEditor(
    (root) => {
      const docOriginTrackerPlugin = $prose(
        () =>
          new Plugin({
            key: docOriginTrackerKey,
            state: {
              init: () => null,
              apply: (tr) => {
                if (tr.docChanged && tr.getMeta('addToHistory') !== false) {
                  const ySyncMeta = tr.getMeta('y-sync$') as
                    | {
                        isChangeOrigin?: boolean;
                        isUndoRedoOperation?: boolean;
                      }
                    | undefined;
                  const isRemoteYjs =
                    remoteApplyDepthRef.current > 0 ||
                    (Boolean(ySyncMeta?.isChangeOrigin) &&
                      !ySyncMeta?.isUndoRedoOperation);
                  if (!isRemoteYjs) {
                    hasLocalEditRef.current = true;
                  }
                  onDirtyRef.current?.({ isRemote: isRemoteYjs });
                }
                return null;
              },
            },
          })
      );

      const pageLinkTriggerPlugin = $prose(
        () =>
          new Plugin({
            key: pageLinkTriggerKey,
            props: {
              handleTextInput(view, from, _to, text) {
                if (!pageContextRef.current || text !== '[' || from < 1) {
                  return false;
                }
                const $from = view.state.doc.resolve(from);
                if ($from.parent.type.name === 'code_block') {
                  return false;
                }
                if ($from.marks().some((m) => m.type.name === 'code')) {
                  return false;
                }
                if ($from.parentOffset < 1) {
                  return false;
                }
                const prevChar = $from.parent.textBetween(
                  $from.parentOffset - 1,
                  $from.parentOffset
                );
                if (prevChar !== '[') {
                  return false;
                }
                view.dispatch(view.state.tr.delete(from - 1, from));
                window.requestAnimationFrame(() =>
                  openPageLinkPicker(view, from - 1)
                );
                return true;
              },
            },
          })
      );

      const imageClickPlugin = $prose(
        () =>
          new Plugin({
            key: imageClickPluginKey,
            props: {
              handleClickOn(view, _pos, node, nodePos) {
                if (node.type.name !== 'image') return false;
                const sel = view.state.selection;
                const alreadySelected =
                  sel instanceof NodeSelection && sel.from === nodePos;
                if (!alreadySelected) {
                  view.dispatch(
                    view.state.tr.setSelection(
                      NodeSelection.create(view.state.doc, nodePos)
                    )
                  );
                }
                window.requestAnimationFrame(() => {
                  const liveEditor = getLiveEditor();
                  if (liveEditor) {
                    try {
                      liveEditor.action((ctx: any) => {
                        syncSelectedImageStateFromCtx(ctx);
                      });
                    } catch {
                      // Ignore if editor unmounted
                    }
                  }
                });
                return false;
              },
            },
          })
      );

      const slashProvider =
        editable && slashMenuElement
          ? new SlashProvider({
              content: slashMenuElement,
              debounce: 0,
              offset: 8,
              shouldShow: (view) => {
                const slashMatch = getSlashMatch(
                  getPlainTextBeforeCursor(view)
                );
                const nextQuery = slashMatch?.query ?? '';

                if (slashQueryRef.current !== nextQuery) {
                  slashQueryRef.current = nextQuery;
                  setSlashQuery(nextQuery);
                  setSelectedSlashIndex(0);
                }

                if (!slashMatch) {
                  return false;
                }

                return (
                  filterSlashCommands(
                    slashMatch.query,
                    Boolean(pageContextRef.current)
                  ).length > 0
                );
              },
            })
          : null;

      const initialContent = pageContextRef.current
        ? rewriteAttachmentMarkdownInbound(content, {
            workspaceId: pageContextRef.current.workspaceId,
            pageFilePath: pageContextRef.current.filePath,
          })
        : content;
      latestInboundContentRef.current = initialContent;

      const editor = Editor.make()
        .config((ctx) => {
          ctx.set(rootCtx, root);
          ctx.set(defaultValueCtx, initialContent);
          ctx.set(editorViewOptionsCtx, { editable: () => editable });
          ctx.update(nodeViewCtx, (existing) => [
            ...existing,
            ['code_block', createCodeBlockNodeView] as [string, any],
          ]);
          ctx.set(imageAttr.key, (node) => {
            const parsed = parseMarkdownImageTitle(node.attrs.title);
            const className = getMarkdownImageClassNames(
              parsed.presentation
            ).join(' ');
            return {
              class: className || undefined,
            };
          });
          ctx.update(linkSchema.key, (prev) => (c) => {
            const spec = prev(c);
            return {
              ...spec,
              parseDOM: [
                {
                  tag: 'a[href]',
                  getAttrs: (dom) => {
                    if (!(dom instanceof HTMLElement)) return false;
                    const rawHref = dom.getAttribute('href') ?? '';
                    const safeHref = sanitizeLinkHref(rawHref);
                    if (!safeHref) return false;
                    return {
                      href: safeHref,
                      title: dom.getAttribute('title'),
                    };
                  },
                },
              ],
              toDOM: (mark) => {
                const rawHref =
                  typeof mark.attrs.href === 'string' ? mark.attrs.href : '';
                const safeHref = sanitizeLinkHref(rawHref);
                const baseAttrs = c.get(linkAttr.key)(mark);
                const domAttrs: Record<string, unknown> = {
                  ...baseAttrs,
                  ...mark.attrs,
                };
                if (safeHref) {
                  domAttrs.href = safeHref;
                } else {
                  delete domAttrs.href;
                }
                return ['a', domAttrs];
              },
            };
          });

          ctx
            .get(listenerCtx)
            .mounted((ctx) => {
              if (editable) {
                scheduleImageToolbarSync(ctx);
                syncFormattingStateFromCtx(ctx);
              }
            })
            .updated((ctx) => {
              if (editable) {
                scheduleImageToolbarSync(ctx);
                syncFormattingStateFromCtx(ctx);
              }
            })
            .selectionUpdated((ctx, currentSelection) => {
              if (editable) {
                scheduleImageToolbarSync(ctx, currentSelection);
                syncFormattingStateFromCtx(ctx);
              }
            })
            .focus((ctx) => {
              if (editable) {
                scheduleImageToolbarSync(ctx);
                syncFormattingStateFromCtx(ctx);
              }
            })
            .blur(() => {
              if (isFocusInImageOrFormatToolbar()) {
                return;
              }
              queueMicrotask(() => {
                if (isFocusInImageOrFormatToolbar()) {
                  return;
                }
                const editor = getLiveEditor();
                if (editor && editor.status === EditorStatus.Created) {
                  try {
                    let hasEditorFocus = false;
                    editor.action((c: any) => {
                      hasEditorFocus = c.get(editorViewCtx).hasFocus();
                    });
                    if (hasEditorFocus) return;
                  } catch {
                    // Ignore if view unavailable
                  }
                }
                if (imageSelectionRafRef.current !== null) {
                  window.cancelAnimationFrame(imageSelectionRafRef.current);
                  imageSelectionRafRef.current = null;
                }
                if (selectedImageRef.current !== null) {
                  setSelectedImage(null);
                }
              });
            });

          if (hasImageUpload) {
            ctx.set(uploadConfig.key, {
              ...ctx.get(uploadConfig.key),
              enableHtmlFileUploader: true,
              uploader: async (files, schema) => {
                const uploadedImages = await uploadImages(Array.from(files));
                const imageNode = schema.nodes.image;
                if (!imageNode || uploadedImages.length === 0) {
                  return [];
                }

                return uploadedImages.map((image) => imageNode.create(image));
              },
            });
          }

          if (slashProvider) {
            ctx.set(nogapsSlash.key, {
              props: {
                handleKeyDown: (_view, event) => {
                  const commands = filteredSlashCommandsRef.current;
                  const isVisible =
                    slashProvider.element.dataset.show === 'true' &&
                    commands.length > 0;

                  if (!isVisible) {
                    return false;
                  }

                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setSelectedSlashIndex((currentIndex) =>
                      stepSlashIndex(currentIndex, commands.length, 'next')
                    );
                    return true;
                  }

                  if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setSelectedSlashIndex((currentIndex) =>
                      stepSlashIndex(currentIndex, commands.length, 'prev')
                    );
                    return true;
                  }

                  if (event.key === 'Enter' || event.key === 'Tab') {
                    event.preventDefault();
                    const selectedCommand =
                      commands[selectedSlashIndexRef.current] ?? commands[0];
                    if (selectedCommand) {
                      runSlashCommand(selectedCommand.id);
                    }
                    return true;
                  }

                  if (event.key === 'Escape') {
                    event.preventDefault();
                    slashProvider.hide();
                    slashQueryRef.current = '';
                    setSlashQuery('');
                    setSelectedSlashIndex(0);
                    return true;
                  }

                  return false;
                },
              },
              view: (view) => {
                const slashContainer = view.dom.parentElement;
                const syncSlashState = (nextView: any, prevState?: any) => {
                  const targetContainer = nextView.dom.parentElement;
                  if (
                    slashMenuElement &&
                    !slashMenuElement.isConnected &&
                    targetContainer
                  ) {
                    targetContainer.appendChild(slashMenuElement);
                  }
                  slashProvider.update(nextView, prevState);
                };

                syncSlashState(view);

                return {
                  update: syncSlashState,
                  destroy: () => {
                    slashProvider.hide();
                    slashProvider.destroy();
                    if (
                      slashMenuElement &&
                      slashContainer &&
                      slashMenuElement.parentElement === slashContainer
                    ) {
                      slashMenuElement.remove();
                    }
                  },
                };
              },
            });
          }
        })
        .use(commonmark)
        .use(gfm)
        // @milkdown/preset-commonmark@7.6 passes string "true"/"false" for `spread`
        // while prosemirror-model@1.26 validates `spread` strictly as boolean.
        .use(
          bulletListSchema.extendSchema((prev) => (c) => {
            const spec = prev(c);
            return spec.attrs?.spread
              ? {
                  ...spec,
                  attrs: {
                    ...spec.attrs,
                    spread: {
                      ...spec.attrs.spread,
                      validate: 'boolean|string',
                    },
                  },
                }
              : spec;
          })
        )
        .use(
          orderedListSchema.extendSchema((prev) => (c) => {
            const spec = prev(c);
            return spec.attrs?.spread
              ? {
                  ...spec,
                  attrs: {
                    ...spec.attrs,
                    spread: {
                      ...spec.attrs.spread,
                      validate: 'boolean|string',
                    },
                  },
                }
              : spec;
          })
        )
        .use(
          listItemSchema.extendSchema((prev) => (c) => {
            const spec = prev(c);
            return spec.attrs?.spread
              ? {
                  ...spec,
                  attrs: {
                    ...spec.attrs,
                    spread: {
                      ...spec.attrs.spread,
                      validate: 'boolean|string',
                    },
                  },
                }
              : spec;
          })
        )
        .use(collabEnabled ? collab : history)
        .use(clipboard)
        .use(docOriginTrackerPlugin)
        .use(listener)
        .use(inlineLinkInputRule)
        .use(redundantListMarkerInputRule)
        .use(blockquoteExitKeymap);

      const formattingStateSyncPlugin = $prose(
        () =>
          new Plugin({
            key: formattingStateSyncKey,
            view() {
              return {
                update(view) {
                  emitFormattingState(view.state);
                },
              };
            },
          })
      );

      const linkShortcutPlugin = $prose(
        () =>
          new Plugin({
            key: linkShortcutKey,
            props: {
              handleDOMEvents: {
                keydown: (_view, event) => {
                  if (
                    (event.metaKey || event.ctrlKey) &&
                    !event.altKey &&
                    !event.shiftKey &&
                    event.key.toLowerCase() === 'k' &&
                    onOpenLinkPopoverRef.current
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    onOpenLinkPopoverRef.current();
                    return true;
                  }
                  return false;
                },
              },
            },
          })
      );

      if (editable) {
        editor.use(pageLinkTriggerPlugin);
        editor.use(imageClickPlugin);
        editor.use(formattingStateSyncPlugin);
        editor.use(linkShortcutPlugin);
      }

      if (hasImageUpload) {
        editor.use(upload);
      }

      if (slashProvider) {
        editor.use(nogapsSlash);
      }

      latestCreatedEditorRef.current = editor;
      editor.onStatusChange((status) => {
        if (status === EditorStatus.Created) {
          if (latestCreatedEditorRef.current === editor) {
            activeEditorRef.current = editor;
            setActiveEditor(editor);
          }
        } else if (
          status === EditorStatus.OnDestroy ||
          status === EditorStatus.Destroyed
        ) {
          if (activeEditorRef.current === editor) {
            activeEditorRef.current = null;
            setActiveEditor(null);
          }
        }
      });

      return editor;
    },
    [
      collabEnabled,
      editable,
      getLiveEditor,
      hasImageUpload,
      imageToolbarElement,
      isFocusInImageOrFormatToolbar,
      openPageLinkPicker,
      slashMenuElement,
      scheduleImageToolbarSync,
      setSelectedImage,
      syncSelectedImageStateFromCtx,
      emitFormattingState,
      syncFormattingStateFromCtx,
      uploadImages,
      runSlashCommand,
    ]
  );

  // Realtime collaboration connection (strictly gated on editable + pageContext + collabUrl)
  useEffect(() => {
    if (
      !activeEditor ||
      !collabEnabled ||
      !collabWorkspaceId ||
      !collabFilePath ||
      !collabUrl
    ) {
      return;
    }

    let cancelled = false;
    let syncTimer: ReturnType<typeof setTimeout> | null = null;

    const emitSerializedMarkdown = (isRemote: boolean) => {
      if (cancelled || activeEditor.status !== EditorStatus.Created) return;
      try {
        activeEditor.action((ctx: any) => {
          const view = ctx.get(editorViewCtx);
          const serialize = ctx.get(serializerCtx);
          const markdown = serialize(view.state.doc);
          latestInboundContentRef.current = markdown;
          if (onChangeRef.current) {
            const portable = pageContextRef.current
              ? rewriteAttachmentMarkdownOutbound(markdown, {
                  workspaceId: pageContextRef.current.workspaceId,
                  pageFilePath: pageContextRef.current.filePath,
                })
              : markdown;
            onChangeRef.current(portable, { isRemote });
          }
          onDirtyRef.current?.({ isRemote });
        });
      } catch {
        // Editor may be tearing down
      }
    };

    const provider = new HocuspocusWsProvider({
      url: collabUrl,
      workspaceId: collabWorkspaceId,
      pagePath: collabFilePath,
      onStatusChange: (status) => {
        if (!cancelled) {
          onCollabStatusChangeRef.current?.(status);
        }
      },
      onPeersChange: (peers) => {
        if (!cancelled) {
          onCollabPeersChangeRef.current?.(peers);
        }
      },
      onAuthError: (message) => {
        if (!cancelled) {
          onCollabAuthErrorRef.current?.(message);
        }
      },
      onDocReset: () => {
        if (!cancelled) {
          onDocResetRef.current?.();
        }
      },
      onSynced: () => {
        if (cancelled || activeEditor.status !== EditorStatus.Created) return;

        try {
          activeEditor.action((ctx: any) => {
            if (cancelled || activeEditor.status !== EditorStatus.Created)
              return;
            const collabService = ctx.get(collabServiceCtx);
            let templateMarkdown = latestInboundContentRef.current;
            let wasFocused = false;
            let prevAnchor = 1;
            let prevHead = 1;
            try {
              const view = ctx.get(editorViewCtx);
              wasFocused =
                Boolean(view) &&
                (view.hasFocus() ||
                  (typeof document !== 'undefined' &&
                    document.activeElement === view.dom));
              prevAnchor = view?.state?.selection?.anchor ?? 1;
              prevHead = view?.state?.selection?.head ?? 1;
              if (
                hasConnectedCollabOnceRef.current ||
                hasLocalEditRef.current
              ) {
                const serialize = ctx.get(serializerCtx);
                templateMarkdown = serialize(view.state.doc);
                latestInboundContentRef.current = templateMarkdown;
              }
            } catch {
              // Fall back to latestInboundContentRef.current
            }
            hasConnectedCollabOnceRef.current = true;
            remoteApplyDepthRef.current += 1;
            try {
              collabService
                .bindDoc(provider.doc)
                .setAwareness(provider.awareness)
                .applyTemplate(templateMarkdown, () => {
                  const fragment = provider.doc.getXmlFragment('prosemirror');
                  return fragment.length === 0;
                })
                .connect();
              try {
                const updatedView = ctx.get(editorViewCtx);
                const docSize = updatedView.state.doc.content.size;
                if (docSize > 0) {
                  const clampedAnchor = Math.min(
                    Math.max(1, prevAnchor),
                    docSize
                  );
                  const clampedHead = Math.min(Math.max(1, prevHead), docSize);
                  const $anchor = updatedView.state.doc.resolve(clampedAnchor);
                  const $head = updatedView.state.doc.resolve(clampedHead);
                  updatedView.dispatch(
                    updatedView.state.tr.setSelection(
                      TextSelection.between($anchor, $head)
                    )
                  );
                }
                if (wasFocused) {
                  updatedView.focus();
                }
              } catch {
                // Ignore if view unavailable
              }
            } finally {
              remoteApplyDepthRef.current = Math.max(
                0,
                remoteApplyDepthRef.current - 1
              );
            }
          });
          if (!cancelled) {
            emitSerializedMarkdown(true);
          }
        } catch {
          // Editor may have unmounted
        }
      },
    });

    const handleBeforeYTransaction = (tr: Y.Transaction) => {
      if (tr.origin === REMOTE_ORIGIN) {
        remoteApplyDepthRef.current += 1;
      }
    };

    const handleAfterYTransaction = (tr: Y.Transaction) => {
      if (tr.origin === REMOTE_ORIGIN) {
        remoteApplyDepthRef.current = Math.max(
          0,
          remoteApplyDepthRef.current - 1
        );
      }
    };

    const handleYDocUpdate = (_update: Uint8Array, origin: unknown) => {
      if (cancelled) return;
      const isRemote = origin === REMOTE_ORIGIN;
      const isUndoRedo = origin instanceof Y.UndoManager;
      if (!isRemote && !isUndoRedo) return;

      if (syncTimer !== null) {
        clearTimeout(syncTimer);
      }
      syncTimer = setTimeout(() => {
        syncTimer = null;
        emitSerializedMarkdown(isRemote);
      }, 200);
    };

    provider.doc.on('beforeTransaction', handleBeforeYTransaction);
    provider.doc.on('afterTransaction', handleAfterYTransaction);
    provider.doc.on('update', handleYDocUpdate);
    onCollabReconnectReadyRef.current?.(() => {
      if (!cancelled) {
        provider.reconnect();
      }
    });
    provider.connect();

    return () => {
      cancelled = true;
      onCollabReconnectReadyRef.current?.(null);
      if (syncTimer !== null) {
        clearTimeout(syncTimer);
        syncTimer = null;
      }
      provider.doc.off('beforeTransaction', handleBeforeYTransaction);
      provider.doc.off('afterTransaction', handleAfterYTransaction);
      provider.doc.off('update', handleYDocUpdate);
      if (activeEditor.status === EditorStatus.Created) {
        try {
          activeEditor.action((ctx: any) => {
            let wasFocused = false;
            let prevAnchor = 1;
            let prevHead = 1;
            try {
              const view = ctx.get(editorViewCtx);
              wasFocused =
                Boolean(view) &&
                (view.hasFocus() ||
                  (typeof document !== 'undefined' &&
                    document.activeElement === view.dom));
              prevAnchor = view?.state?.selection?.anchor ?? 1;
              prevHead = view?.state?.selection?.head ?? 1;
              const serialize = ctx.get(serializerCtx);
              latestInboundContentRef.current = serialize(view.state.doc);
            } catch {
              // Ignore if view unavailable
            }
            ctx.get(collabServiceCtx).disconnect();
            try {
              const updatedView = ctx.get(editorViewCtx);
              const docSize = updatedView.state.doc.content.size;
              if (docSize > 0) {
                const clampedAnchor = Math.min(
                  Math.max(1, prevAnchor),
                  docSize
                );
                const clampedHead = Math.min(Math.max(1, prevHead), docSize);
                const $anchor = updatedView.state.doc.resolve(clampedAnchor);
                const $head = updatedView.state.doc.resolve(clampedHead);
                updatedView.dispatch(
                  updatedView.state.tr.setSelection(
                    TextSelection.between($anchor, $head)
                  )
                );
              }
              if (wasFocused) {
                updatedView.focus();
              }
            } catch {
              // Ignore if view unavailable
            }
          });
        } catch {
          // Ignore if editor already destroyed
        }
      }
      provider.destroy();
    };
  }, [
    activeEditor,
    collabEnabled,
    collabUrl,
    collabWorkspaceId,
    collabFilePath,
  ]);

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          void insertUploadedImages(files);
        }}
      />

      {slashMenuElement
        ? createPortal(
            <div
              className="milkdown-slash-menu-panel"
              role="listbox"
              aria-label="Editor commands"
            >
              {filteredSlashCommands.map((command, index) => (
                <button
                  key={command.id}
                  type="button"
                  role="option"
                  aria-selected={activeSlashIndex === index}
                  className="milkdown-slash-menu-item"
                  data-active={activeSlashIndex === index ? 'true' : 'false'}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    setSelectedSlashIndex(index);
                    runSlashCommand(command.id);
                  }}
                  onMouseEnter={() => setSelectedSlashIndex(index)}
                >
                  <span className="milkdown-slash-menu-title">
                    {command.title}
                  </span>
                  <span className="milkdown-slash-menu-description">
                    {command.description}
                  </span>
                </button>
              ))}
            </div>,
            slashMenuElement
          )
        : null}

      {editable && imageToolbarElement && selectedImage
        ? createPortal(
            <div
              className="milkdown-image-toolbar-panel"
              role="toolbar"
              aria-label="Image controls"
              onMouseDown={(event) => {
                if (
                  event.target instanceof HTMLElement &&
                  event.target.closest('input, label')
                ) {
                  return;
                }
                event.preventDefault();
              }}
            >
              <div
                className="milkdown-image-toolbar-group"
                role="group"
                aria-label="Image size"
              >
                {IMAGE_SIZE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="milkdown-image-toolbar-button"
                    aria-pressed={selectedImage.size === option.value}
                    data-active={
                      selectedImage.size === option.value ? 'true' : 'false'
                    }
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      applySelectedImagePresentation({ size: option.value });
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              <div
                className="milkdown-image-toolbar-separator"
                aria-hidden="true"
              />

              <div
                className="milkdown-image-toolbar-group"
                role="group"
                aria-label="Image alignment"
              >
                {IMAGE_ALIGNMENT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="milkdown-image-toolbar-button"
                    aria-pressed={selectedImage.align === option.value}
                    data-active={
                      selectedImage.align === option.value ? 'true' : 'false'
                    }
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      applySelectedImagePresentation({ align: option.value });
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              <div
                className="milkdown-image-toolbar-separator"
                aria-hidden="true"
              />

              <div className="milkdown-image-toolbar-alt">
                <label
                  htmlFor={floatingAltInputId}
                  className="milkdown-image-toolbar-alt-label"
                >
                  Alt text
                </label>
                <input
                  id={floatingAltInputId}
                  type="text"
                  className="milkdown-image-toolbar-alt-input"
                  value={floatingAltDraft}
                  placeholder="Describe image"
                  onChange={(event) =>
                    setFloatingAltDraftState({
                      key: selectedImageAltKey,
                      value: event.target.value,
                    })
                  }
                  onBlur={() => {
                    if (skipNextFloatingAltBlurCommitRef.current) {
                      skipNextFloatingAltBlurCommitRef.current = false;
                      return;
                    }
                    applySelectedImageAlt(floatingAltDraft);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      skipNextFloatingAltBlurCommitRef.current = true;
                      applySelectedImageAlt(floatingAltDraft);
                      focusEditorView();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      skipNextFloatingAltBlurCommitRef.current = true;
                      setFloatingAltDraftState(null);
                      focusEditorView();
                    }
                  }}
                />
              </div>
            </div>,
            imageToolbarElement
          )
        : null}

      {pageLinkPicker && pageContext ? (
        <PageLinkPicker
          workspaceId={pageContext.workspaceId}
          fromFilePath={pageContext.filePath}
          excludePageId={pageContext.pageId}
          position={{ left: pageLinkPicker.left, top: pageLinkPicker.top }}
          onSelect={insertPageLink}
          onClose={() => {
            setPageLinkPicker(null);
            const editor = getLiveEditor();
            if (editor) {
              try {
                editor.action((ctx: any) => {
                  ctx.get(editorViewCtx).focus();
                });
              } catch {
                // Ignore if editor unmounted
              }
            }
          }}
        />
      ) : null}

      <Milkdown />

      <TableHoverControls editable={editable} />
    </>
  );
}

export const MilkdownEditor = memo(function MilkdownEditor({
  content,
  onChange,
  onDirty,
  editable = true,
  className,
  onEditorReady,
  editorHandleRef,
  onFormattingStateChange,
  onOpenLinkPopover,
  onCollabStatusChange,
  onCollabPeersChange,
  onCollabAuthError,
  onCollabReconnectReady,
  onDocReset,
  pageContext,
}: MilkdownEditorProps) {
  const router = useRouter();
  const params = useParams();
  const workspaceSlug =
    typeof params?.workspaceSlug === 'string' ? params.workspaceSlug : null;
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const handleClick = useCallback(
    async (event: React.MouseEvent<HTMLDivElement>) => {
      const anchor = (event.target as HTMLElement | null)?.closest('a');
      if (!(anchor instanceof HTMLAnchorElement)) return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref) return;

      const safeHref = sanitizeLinkHref(rawHref);
      if (!safeHref) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      // Only intercept relative .md links (workspace-internal page links).
      if (
        safeHref.startsWith('http://') ||
        safeHref.startsWith('https://') ||
        safeHref.startsWith('mailto:') ||
        safeHref.startsWith('#') ||
        safeHref.startsWith('/api/')
      ) {
        return;
      }

      const { path, id } = stripPageLinkQuery(safeHref);
      if (!path.endsWith('.md')) return;
      if (!pageContext || !workspaceSlug) return;

      // In edit mode, require Cmd/Ctrl+Click to follow relative .md links so
      // plain clicks place the caret inside the link label without navigating.
      if (editable && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      // Prefer id-based resolution (stable across renames). Fall back to
      // resolving the relative path against the current page.
      let targetFilePath: string | null = null;
      if (id) {
        try {
          const row = await queryClient.fetchQuery(
            trpc.page.getFilePathById.queryOptions({
              workspaceId: pageContext.workspaceId,
              pageId: id,
            })
          );
          targetFilePath = row?.filePath ?? null;
        } catch {
          targetFilePath = null;
        }
      }
      if (!targetFilePath) {
        targetFilePath = resolveFromPage(pageContext.filePath, path);
      }
      if (!targetFilePath) return;

      const inAppPath = targetFilePath.replace(/\.md$/, '');
      router.push(`/${workspaceSlug}/${inAppPath}`);
    },
    [editable, pageContext, queryClient, router, trpc, workspaceSlug]
  );

  return (
    <MilkdownProvider>
      <div
        className={`milkdown-editor-wrapper ${className ?? ''}`}
        onClickCapture={handleClick}
      >
        <MilkdownEditorInner
          content={content}
          onChange={onChange}
          onDirty={onDirty}
          editable={editable}
          onEditorReady={onEditorReady}
          editorHandleRef={editorHandleRef}
          onFormattingStateChange={onFormattingStateChange}
          onOpenLinkPopover={onOpenLinkPopover}
          onCollabStatusChange={onCollabStatusChange}
          onCollabPeersChange={onCollabPeersChange}
          onCollabAuthError={onCollabAuthError}
          onCollabReconnectReady={onCollabReconnectReady}
          onDocReset={onDocReset}
          pageContext={pageContext}
        />
      </div>
    </MilkdownProvider>
  );
});
