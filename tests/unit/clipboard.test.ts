import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { copyTextToClipboard } from '../../apps/web/lib/clipboard';

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  'navigator'
);
const originalDocumentDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  'document'
);

function setGlobalProperty(name: 'navigator' | 'document', value: unknown) {
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

function restoreGlobalProperty(
  name: 'navigator' | 'document',
  descriptor: PropertyDescriptor | undefined
) {
  if (descriptor) {
    Object.defineProperty(globalThis, name, descriptor);
  } else {
    delete (globalThis as Record<string, unknown>)[name];
  }
}

interface MockTextarea {
  value: string;
  attributes: Record<string, string>;
  style: Record<string, string>;
  selected: boolean;
  setAttribute(name: string, value: string): void;
  select(): void;
}

function createMockDocument(execCommandImpl: (command: string) => boolean) {
  const appendedNodes: MockTextarea[] = [];
  const removedNodes: MockTextarea[] = [];
  const execCalls: string[] = [];
  let createdTextarea: MockTextarea | null = null;

  const mockDocument = {
    body: {
      appendChild(node: MockTextarea) {
        appendedNodes.push(node);
        return node;
      },
      removeChild(node: MockTextarea) {
        removedNodes.push(node);
        return node;
      },
    },
    createElement(tag: string) {
      assert.equal(tag, 'textarea');
      const textarea: MockTextarea = {
        value: '',
        attributes: {},
        style: {},
        selected: false,
        setAttribute(name: string, value: string) {
          this.attributes[name] = value;
        },
        select() {
          this.selected = true;
        },
      };
      createdTextarea = textarea;
      return textarea;
    },
    execCommand(command: string) {
      execCalls.push(command);
      return execCommandImpl(command);
    },
  };

  return {
    mockDocument,
    appendedNodes,
    removedNodes,
    execCalls,
    getCreatedTextarea: () => createdTextarea,
  };
}

afterEach(() => {
  restoreGlobalProperty('navigator', originalNavigatorDescriptor);
  restoreGlobalProperty('document', originalDocumentDescriptor);
});

describe('copyTextToClipboard', () => {
  it('uses navigator.clipboard.writeText when available and resolves true', async () => {
    const written: string[] = [];
    setGlobalProperty('navigator', {
      clipboard: {
        writeText: async (text: string) => {
          written.push(text);
        },
      },
    });
    setGlobalProperty('document', undefined);

    const result = await copyTextToClipboard('https://nogaps.ai/docs');
    assert.equal(result, true);
    assert.deepEqual(written, ['https://nogaps.ai/docs']);
  });

  it('falls back to a hidden readonly textarea and execCommand when Clipboard API rejects', async () => {
    setGlobalProperty('navigator', {
      clipboard: {
        writeText: async () => {
          throw new Error('NotAllowedError');
        },
      },
    });
    const {
      mockDocument,
      appendedNodes,
      removedNodes,
      execCalls,
      getCreatedTextarea,
    } = createMockDocument(() => true);
    setGlobalProperty('document', mockDocument);

    const result = await copyTextToClipboard('secret-token-123');
    assert.equal(result, true);

    const textarea = getCreatedTextarea();
    assert.ok(textarea);
    assert.equal(textarea.value, 'secret-token-123');
    assert.equal(textarea.attributes.readonly, '');
    assert.equal(textarea.style.position, 'fixed');
    assert.equal(textarea.style.opacity, '0');
    assert.equal(textarea.selected, true);
    assert.deepEqual(execCalls, ['copy']);
    assert.deepEqual(appendedNodes, [textarea]);
    assert.deepEqual(removedNodes, [textarea]);
  });

  it('falls back to textarea when navigator.clipboard is unavailable', async () => {
    setGlobalProperty('navigator', {});
    const { mockDocument, appendedNodes, removedNodes, execCalls } =
      createMockDocument(() => true);
    setGlobalProperty('document', mockDocument);

    const result = await copyTextToClipboard('fallback-copy');
    assert.equal(result, true);
    assert.deepEqual(execCalls, ['copy']);
    assert.equal(appendedNodes.length, 1);
    assert.equal(removedNodes.length, 1);
  });

  it('returns false and cleans up the textarea when execCommand returns false', async () => {
    setGlobalProperty('navigator', undefined);
    const { mockDocument, appendedNodes, removedNodes } = createMockDocument(
      () => false
    );
    setGlobalProperty('document', mockDocument);

    const result = await copyTextToClipboard('unsuccessful-copy');
    assert.equal(result, false);
    assert.equal(appendedNodes.length, 1);
    assert.equal(removedNodes.length, 1);
    assert.equal(removedNodes[0], appendedNodes[0]);
  });

  it('resolves false and still removes the textarea when execCommand throws', async () => {
    setGlobalProperty('navigator', undefined);
    const { mockDocument, appendedNodes, removedNodes } = createMockDocument(
      () => {
        throw new Error('execCommand failed');
      }
    );
    setGlobalProperty('document', mockDocument);

    const result = await copyTextToClipboard('throwing-copy');
    assert.equal(result, false);
    assert.equal(appendedNodes.length, 1);
    assert.equal(removedNodes.length, 1);
    assert.equal(removedNodes[0], appendedNodes[0]);
  });

  it('resolves false safely in non-DOM environments', async () => {
    setGlobalProperty('navigator', undefined);
    setGlobalProperty('document', undefined);
    assert.equal(await copyTextToClipboard('no-dom'), false);

    setGlobalProperty('document', { body: null });
    assert.equal(await copyTextToClipboard('no-body'), false);
  });
});
