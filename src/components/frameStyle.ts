import type {CSSProperties} from 'react';
import type {Frame} from '../data/publicLanding';
export const centered:Frame={fit:'cover',x:50,y:50,zoom:1};
export function frameStyle(frame?:Frame):CSSProperties|undefined {
  if(!frame)return;
  const position=frame.x+'% '+frame.y+'%';
  return {objectFit:frame.fit,objectPosition:position,transformOrigin:position,transform:'scale('+frame.zoom+')',backgroundColor:'#11120f'};
}
