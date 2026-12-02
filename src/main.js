import React from 'react';
import { createRoot } from 'react-dom/client';
import htm from 'htm';
import { App } from './ui/app.js';

const html = htm.bind(React.createElement);
clearTimeout(window.__ndBootTimer);
const root = createRoot(document.getElementById('root'));
root.render(html`<${App} />`);
window.__nd = { version: '1.0.0' };
