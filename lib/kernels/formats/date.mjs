import { _pr2 } from './_pr2.mjs'
export function fmt_date (s) { {if(s.length!==10||(s.charCodeAt(4)^45|s.charCodeAt(7)^45)!==0)return false;const _qc=_pr2(s,0),_qy=_pr2(s,2),_qm=_pr2(s,5),_qd=_pr2(s,8);if((_qc|_qy|_qm-1|12-_qm|_qd-1)<0)return false;if(_qd>28&&_qd>(_qm===2?28:30|_qm^_qm>>3)&&(_qm!==2||_qd!==29||(_qy&3)!==0||_qy===0&&(_qc&3)!==0))return false}; return true }
