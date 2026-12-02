import React from 'react';
import {createRoot} from 'react-dom/client';
import {MembershipBillingSandbox} from './MembershipBillingSandbox';
import './billing-sandbox.css';

// Separate Pages-only entry; not imported by App, node-entry or production billing.
const allowed=typeof __CONVERSATION_PROTOTYPE__!=='undefined' && __CONVERSATION_PROTOTYPE__
  && ['menibl.github.io','localhost','127.0.0.1'].includes(window.location.hostname);
createRoot(document.getElementById('root')!).render(allowed ? <MembershipBillingSandbox/>:<p dir="rtl">סביבת הדמה אינה זמינה כאן.</p>);
