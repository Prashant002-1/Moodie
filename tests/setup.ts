/**
 * Frontend Test Environment Setup
 * 
 * Global test configuration for Vitest, including browser file, image,
 * localStorage, and environment mocks.
 */

import '@testing-library/jest-dom';
import { beforeEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { forgetResources } from '../src/hooks/usePagedResource';

// Today, Tonight and notifications are read by the shell on every signed-in page. Unless a test says
// otherwise there is nothing new: no unread, no film chosen, a question nobody has answered.
vi.mock('../src/services/todayService', async original => {
  const real = await original<typeof import('../src/services/todayService')>();
  const tonight = { day: '2026-01-01', pick: null, last: null, films: [] };
  const daily = { day: '2026-01-01', question: { id: 'q', prompt: 'A film for a quiet test', lean: null }, open: true, revealed: false, mine: null, answered: { total: 0, following: [] }, answers: [] };
  return { ...real, todayService: {
    today: async () => ({ day: '2026-01-01', question: { id: 'q', prompt: 'A film for a quiet test', answered: false, mine: null, friends: [], total: 0 },
      waiting: { to_watch: 0, reminders_due: 0, to_reply: 0 }, activity: { unseen: 0, new_responses: 0, seen_at: null }, notifications: { unread: 0 },
      memory: null, tonight: { pick: null, last: null }, film: null, diary: 0, connected: false }),
    daily: async () => ({ ...daily, previous: daily }), answer: async () => undefined, clearAnswer: async () => undefined,
    tonight: async () => tonight, choose: async () => tonight, unchoose: async () => tonight,
    notifications: async () => ({ notifications: [], next: null, unread: 0 }), markRead: async () => 0, opened: async () => 0,
    preferences: async () => ({ push: true, categories: [], quiet: { start: 22, end: 8 }, timezone: null }), setPreferences: async () => ({ push: true, categories: [], quiet: { start: 22, end: 8 }, timezone: null }),
  } };
});

// Exercise the browser adapter itself, with isolated databases for each test.
beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); forgetResources(); });

/**
 * Mock URL object methods for blob handling
 * 
 * Provides mock implementations of createObjectURL and revokeObjectURL
 * for testing file and media blob operations.
 */
// jsdom has no layout: a page that opens at its top has nothing to scroll.
window.scrollTo = vi.fn();

global.URL.createObjectURL = vi.fn().mockReturnValue('mock-url');
global.URL.revokeObjectURL = vi.fn();

/**
 * Mock FileReader for file upload testing
 * 
 * Simulates file reading operations with mock base64 data output
 * for testing optional photo attachment.
 */
global.FileReader = class MockFileReader {
  static readonly EMPTY = 0;
  static readonly LOADING = 1;
  static readonly DONE = 2;

  onload: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  result: string | null = null;
  readyState: number = FileReader.DONE;

  /**
   * Mock implementation of readAsDataURL
   * 
   * @param file - File to read (mocked)
   */
  readAsDataURL(file: File) {
    this.readyState = FileReader.LOADING;
    setTimeout(() => {
      this.result = 'data:image/jpeg;base64,mock-base64-data';
      this.readyState = FileReader.DONE;
      if (this.onload) {
        this.onload({ target: { result: this.result } });
      }
    }, 0);
  }

  // Add other required FileReader methods
  readAsArrayBuffer(blob: Blob): void {}
  readAsBinaryString(blob: Blob): void {}
  readAsText(blob: Blob, encoding?: string): void {}
  abort(): void {}
  addEventListener(type: string, listener: EventListener): void {}
  removeEventListener(type: string, listener: EventListener): void {}
  dispatchEvent(event: Event): boolean { return true; }
} as any;

/**
 * Mock Image constructor for image loading testing
 * 
 * Provides mock Image implementation with automatic onload triggering
 * for testing optional photo preparation.
 */
global.Image = class MockImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src: string = '';
  width: number = 640;
  height: number = 480;
  complete: boolean = true;
  naturalWidth: number = 640;
  naturalHeight: number = 480;
  alt: string = '';
  align: string = '';
  border: string = '';

  /**
   * Mock constructor that auto-triggers onload event
   */
  constructor(width?: number, height?: number) {
    if (width) this.width = width;
    if (height) this.height = height;
    setTimeout(() => {
      if (this.onload) {
        this.onload();
      }
    }, 0);
  }

  // Add other required HTMLImageElement methods
  addEventListener(type: string, listener: EventListener): void {}
  removeEventListener(type: string, listener: EventListener): void {}
  dispatchEvent(event: Event): boolean { return true; }
  getAttribute(name: string): string | null { return null; }
  setAttribute(name: string, value: string): void {}
  removeAttribute(name: string): void {}
  hasAttribute(name: string): boolean { return false; }
  getBoundingClientRect(): DOMRect { return new DOMRect(); }
} as any;

/**
 * Mock localStorage for browser storage testing
 * 
 * Provides mock implementations of localStorage methods for testing
 * user preferences and authentication token storage.
 */
const localStorageMock = {
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
};
Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
});

/**
 * Mock environment variables
 * 
 * Provides test-safe API keys and URLs for testing API integration
 */
Object.defineProperty(import.meta, 'env', {
  value: {
    VITE_TMDB_API_KEY: 'mock-api-key',
    VITE_API_BASE_URL: 'http://localhost:3001',
  },
  writable: true,
});
