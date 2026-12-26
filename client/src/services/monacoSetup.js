import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';

// Configure Monaco web workers to load from local Webpack bundle (zero CDN / SPA fallback errors)
if (typeof window !== 'undefined') {
  window.MonacoEnvironment = {
    getWorker() {
      return new Worker(
        new URL('monaco-editor/editor/editor.worker.js', import.meta.url)
      );
    }
  };
}

// Configure @monaco-editor/react to use the local npm monaco-editor package strictly offline
loader.config({ monaco });
