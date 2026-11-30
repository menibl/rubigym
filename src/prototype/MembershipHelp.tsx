import React,{type ReactNode} from 'react';
import {chatUiEnabled} from './integration';

// Optional explanation only. Prices, selections, consent and errors must stay
// outside this disclosure; it has no form controls or business side effects.
export function MembershipHelp({label,children}:{label:string;children:ReactNode}){
  if(!chatUiEnabled())return <>{children}</>;
  return <details className="membership-help"><summary aria-label={`מידע נוסף: ${label}`} title={label}><span aria-hidden="true">?</span></summary><div className="membership-help-content">{children}</div></details>;
}
