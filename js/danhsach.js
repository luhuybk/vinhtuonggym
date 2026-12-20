/* Dấu đầu dòng trong ô viết dài (Sổ tay, Sửa chữa – bảo hành), cùng kiểu
   với web nhật ký giao dịch:
     "-" / "*" / "1." + dấu cách ở đầu dòng → "  • " / "  1. "
     Enter  → mục tiếp theo cùng cấp; Enter ở mục trống → lùi ra một cấp, hết cấp thì thoát
     Tab / Shift+Tab ở một mục → mục con / đưa ra một cấp (mục con đánh số lại từ 1)
     Shift+Enter trong mục → xuống dòng, chữ canh thẳng dưới chữ của mục
     "[]" + dấu cách → ô tích ☐;  "---" + dấu cách → đường kẻ
   Điện thoại không có phím Tab nên ô nào có thanh nút (dsThanh) thì bấm nút
   "→ Mục con" / "← Ra ngoài" thay cho Tab.

   Chỉ ô <textarea data-ds> mới có — ô ghi chú khác trong app giữ như cũ.
   Lúc hiện ra, dsHtml() vẽ mỗi mục một hàng, dòng dài canh thẳng dưới chữ. */

/* Chuẩn hoá để tìm: bỏ dấu, chữ thường, mọi dấu câu thành dấu cách. */
const timChu = s => khongDau(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const DS_LUI = '  ';
const DS_MUC = /^(\s*)(?:(\d{1,3})([.)])|([•\-+*☐☑]))(\s+)(.*)$/;
const DS_KE = '────────────────────────';
const dsLaKe = line => /^\s*(-{3,}|─{3,})\s*$/.test(line);
const DS_TICH = {'[]': '☐', '[ ]': '☐', '[x]': '☑', '[X]': '☑'};
const dsDauSau = mark => (mark === '*' ? '•' : mark === '☑' ? '☐' : mark);

function dsDoc(line){
  const m = DS_MUC.exec(line);
  if (!m) return null;
  const [, indent, num, sep, mark, gap, text] = m;
  const marker = num ? `${num}${sep}` : mark;
  return {indent, num: num ? Number(num) : null, sep: sep || '', mark: mark || '', gap, text,
          textCol: indent.length + marker.length + gap.length};
}

const dsDong = (indent, it, num) => `${indent}${it.num !== null ? `${num ?? it.num}${it.sep}` : it.mark}${it.gap}${it.text}`;

/* Cụm danh sách chứa dòng i: các dòng liền nhau là mục, hoặc dòng thụt lề nối tiếp một mục. */
function dsCum(lines, i){
  const trong = k => lines[k].trim() !== '' && (dsDoc(lines[k]) || /^\s/.test(lines[k]));
  let a = i;
  while (a > 0 && trong(a - 1)) a -= 1;
  while (a < i && !dsDoc(lines[a])) a += 1;
  let b = i;
  while (b < lines.length - 1 && trong(b + 1)) b += 1;
  return [a, b];
}

/* Đánh lại số trong cụm: mỗi cấp đếm liền mạch từ số của mục đầu tiên ở cấp đó. */
function dsDanhSo(lines, a, b){
  const stack = [];
  for (let k = a; k <= b; k += 1){
    const it = dsDoc(lines[k]);
    if (!it) continue;
    const d = it.indent.length;
    while (stack.length && stack[stack.length - 1].indent > d) stack.pop();
    let top = stack[stack.length - 1];
    if (!top || top.indent < d){ top = {indent: d, next: null}; stack.push(top); }
    if (it.num === null){ top.next = null; continue; }
    const n = top.next ?? it.num;
    if (n !== it.num) lines[k] = dsDong(it.indent, it, n);
    top.next = n + 1;
  }
}

function dsTrenCung(lines, i, a, test){
  for (let k = i - 1; k >= a; k -= 1){
    const it = dsDoc(lines[k]);
    if (it && test(it.indent.length)) return it;
  }
  return null;
}

function dsLuiLai(lines, i, a, it, indent){
  const sib = dsTrenCung(lines, i, a, d => d <= indent.length);
  const num = it.num === null ? null : sib && sib.indent.length === indent.length && sib.num !== null ? sib.num + 1 : 1;
  lines[i] = dsDong(indent, it, num);
}

/* Một phím: "space" | "enter" | "tab". Trả {value, caret} mới, hoặc null nếu không liên quan. */
function dsPhim(value, caret, key, shift){
  const lineStart = value.lastIndexOf('\n', caret - 1) + 1;
  const lines = value.split('\n');
  const i = value.slice(0, lineStart).split('\n').length - 1;
  const col = caret - lineStart;
  const done = (caretLine, caretCol) => {
    const out = lines.join('\n');
    const pos = lines.slice(0, caretLine).reduce((n, l) => n + l.length + 1, 0) + caretCol;
    return out === value && pos === caret ? null : {value: out, caret: pos};
  };
  const finish = (caretLine, colOf) => {
    const [a, b] = dsCum(lines, caretLine);
    dsDanhSo(lines, a, b);
    return done(caretLine, colOf());
  };

  if (key === 'space'){
    if (shift) return null;
    const head = lines[i].slice(0, col);
    if (/^\s*-{3,}$/.test(head) && !lines[i].slice(col).trim()){
      lines.splice(i, 1, DS_KE, '');
      return done(i + 1, 0);
    }
    const m = /^(\s*)(\d{1,3}[.)]|\*|-|\[ ?\]|\[[xX]\])$/.exec(head);
    if (!m) return null;
    const marker = m[2] === '*' || m[2] === '-' ? '•' : DS_TICH[m[2]] || m[2];
    if (m[1] && marker === m[2]) return null;
    const indent = m[1] || DS_LUI;
    lines[i] = `${indent}${marker} ${lines[i].slice(col)}`;
    return finish(i, () => indent.length + marker.length + 1);
  }

  const it = dsDoc(lines[i]);

  if (key === 'enter' && shift){
    let pad;
    if (it) pad = ' '.repeat(it.textCol);
    else {
      const [a] = dsCum(lines, i);
      if (!/^\s+\S/.test(lines[i]) || !dsDoc(lines[a])) return null;
      pad = lines[i].match(/^\s*/)[0];
    }
    if (col < pad.length && it) return null;
    lines.splice(i, 1, lines[i].slice(0, col), pad + lines[i].slice(col).replace(/^\s+/, ''));
    return done(i + 1, pad.length);
  }

  if (!it){
    if (key !== 'enter' || !/^\s+\S/.test(lines[i])) return null;
    const [a] = dsCum(lines, i);
    const owner = dsTrenCung(lines, i + 1, a, () => true);
    if (!owner || lines[i].match(/^\s*/)[0].length < owner.textCol) return null;
    const head = lines[i].slice(0, col);
    const tail = lines[i].slice(col).replace(/^\s+/, '');
    const next = dsDong(owner.indent, {...owner, mark: dsDauSau(owner.mark), gap: ' ', text: tail},
      owner.num === null ? null : owner.num + 1);
    lines.splice(i, 1, head, next);
    return finish(i + 1, () => dsDoc(lines[i + 1]).textCol);
  }
  const [a] = dsCum(lines, i);

  if (key === 'tab'){
    const stay = {value, caret};
    const d = it.indent.length;
    let indent;
    if (shift){
      const parent = dsTrenCung(lines, i, a, x => x < d);
      if (!parent) return stay;
      indent = parent.indent;
    } else {
      const prev = dsTrenCung(lines, i, a, () => true);
      if (!prev) return stay;
      if (prev.indent.length > d) indent = prev.indent;
      else if (prev.indent.length === d) indent = ' '.repeat(prev.textCol);
      else return stay;
    }
    dsLuiLai(lines, i, a, it, indent);
    return finish(i, () => dsDoc(lines[i]).textCol + Math.max(0, col - it.textCol));
  }

  if (key === 'enter'){
    if (col < it.textCol) return null;
    if (!it.text.trim()){
      const parent = dsTrenCung(lines, i, a, x => x < it.indent.length);
      if (parent){
        dsLuiLai(lines, i, a, it, parent.indent);
        return finish(i, () => dsDoc(lines[i]).textCol);
      }
      lines[i] = '';
      return finish(i, () => 0);
    }
    const head = lines[i].slice(0, col);
    const tail = lines[i].slice(col).replace(/^\s+/, '');
    const next = dsDong(it.indent, {...it, mark: dsDauSau(it.mark), gap: it.gap.length > 1 ? it.gap : ' ', text: tail},
      it.num === null ? null : it.num + 1);
    lines.splice(i, 1, head, next);
    return finish(i + 1, () => dsDoc(lines[i + 1]).textCol);
  }
  return null;
}

/* Nút trên thanh: đổi dòng đang đứng thành "•" / "1." / "☐" (bấm lại thì bỏ dấu),
   hoặc thụt vào / đưa ra như Tab. */
function dsLenh(value, caret, cmd){
  if (cmd === 'vao' || cmd === 'ra'){
    const r = dsPhim(value, caret, 'tab', cmd === 'ra');
    return r && (r.value !== value || r.caret !== caret) ? r : null;
  }
  const lineStart = value.lastIndexOf('\n', caret - 1) + 1;
  const lines = value.split('\n');
  const i = value.slice(0, lineStart).split('\n').length - 1;
  const col = caret - lineStart;
  const it = dsDoc(lines[i]);
  const dau = cmd === 'so' ? '1.' : cmd === 'tich' ? '☐' : '•';
  const cung = it && (cmd === 'so' ? it.num !== null : cmd === 'tich' ? /[☐☑]/.test(it.mark) : it.num === null && !/[☐☑]/.test(it.mark));
  let caretCol;
  if (cung){
    lines[i] = it.text;
    caretCol = Math.max(0, col - it.textCol);
  } else {
    const indent = it ? it.indent : DS_LUI;
    const text = it ? it.text : lines[i].replace(/^\s+/, '');
    const bo = it ? it.textCol : lines[i].length - text.length;   /* phần đầu dòng bị thay */
    lines[i] = `${indent}${dau} ${text}`;
    caretCol = indent.length + dau.length + 1 + Math.max(0, col - bo);
  }
  const [a, b] = dsCum(lines, i);
  dsDanhSo(lines, a, b);
  caretCol = Math.min(caretCol, lines[i].length);
  const pos = lines.slice(0, i).reduce((n, l) => n + l.length + 1, 0) + caretCol;
  return {value: lines.join('\n'), caret: pos};
}

/* Chèn qua execCommand để Cmd+Z vẫn hoàn tác được; chỉ thay đúng đoạn khác nhau. */
function dsGhi(el, next){
  const old = el.value;
  if (old === next.value && el.selectionStart === next.caret) return;
  let p = 0;
  while (p < old.length && p < next.value.length && old[p] === next.value[p]) p += 1;
  let s = 0;
  while (s < old.length - p && s < next.value.length - p && old[old.length - 1 - s] === next.value[next.value.length - 1 - s]) s += 1;
  const text = next.value.slice(p, next.value.length - s);
  el.setSelectionRange(p, old.length - s);
  let ok = false;
  try{ ok = document.execCommand && (text ? document.execCommand('insertText', false, text) : document.execCommand('delete')); }catch(e){}
  if (!ok || el.value !== next.value){
    el.value = next.value;
    el.dispatchEvent(new Event('input', {bubbles: true}));
  }
  el.setSelectionRange(next.caret, next.caret);
}

document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  /* Bộ gõ tiếng Việt đang ghép chữ thì phím là để chốt chữ. */
  if (e.isComposing || e.keyCode === 229) return;
  const key = e.key === ' ' ? 'space' : e.key === 'Enter' ? 'enter' : e.key === 'Tab' ? 'tab' : null;
  if (!key) return;
  const el = e.target;
  if (!el || el.tagName !== 'TEXTAREA' || !el.hasAttribute('data-ds') || el.readOnly || el.disabled) return;
  if (el.selectionStart !== el.selectionEnd) return;
  const next = dsPhim(el.value, el.selectionStart, key, e.shiftKey);
  if (!next) return;
  e.preventDefault();
  dsGhi(el, next);
});

/* Thanh nút dưới ô viết. mousedown chặn mặc định để ô viết không mất con trỏ. */
function dsThanh(id){
  const n = (cmd, chu, tit) => `<button type="button" class="dsnut" data-ds-cmd="${cmd}" data-ds-for="${id}" title="${tit}">${chu}</button>`;
  return `<div class="dsthanh">${n('cham', '• Dấu chấm', 'Dòng này thành gạch đầu dòng')}${n('so', '1. Số', 'Dòng này thành mục đánh số')}${
    n('vao', '→ Mục con', 'Thụt vào thành mục con (như phím Tab)')}${n('ra', '← Ra ngoài', 'Đưa ra một cấp (như Shift+Tab)')}${
    n('tich', '☐ Ô tích', 'Dòng này thành ô tích')}</div>`;
}
document.addEventListener('mousedown', e => {
  if (e.target.closest && e.target.closest('[data-ds-cmd]')) e.preventDefault();
});
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-ds-cmd]');
  if (!b) return;
  const el = document.getElementById(b.dataset.dsFor);
  if (!el) return;
  el.focus();
  const next = dsLenh(el.value, el.selectionStart, b.dataset.dsCmd);
  if (next) dsGhi(el, next);
});

/* Vẽ chữ có danh sách: mỗi mục một hàng, mục con lùi đúng cấp, "---" thành
   đường kẻ, địa chỉ web thành link. Không có danh sách thì trả chữ thường
   (ô chứa giữ xuống dòng bằng pre-wrap). */
function dsHtml(text){
  const link = t => esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  const s = text == null ? '' : String(text);
  const lines = s.split('\n');
  if (!lines.some(l => dsDoc(l) || dsLaKe(l))) return link(s);
  const out = [];
  let stack = [], level = -1;
  lines.forEach(line => {
    const it = dsDoc(line);
    if (it){
      const d = it.indent.length;
      if (level < 0) stack = [];
      while (stack.length && stack[stack.length - 1] > d) stack.pop();
      if (!stack.length || stack[stack.length - 1] < d) stack.push(d);
      level = stack.length - 1;
      const tich = it.mark === '☐' || it.mark === '☑';
      const mark = it.num !== null ? `${it.num}${it.sep}` : it.mark === '*' || it.mark === '-' ? '•' : it.mark;
      out.push(`<span class="dsli${it.mark === '☑' ? ' dsxong' : ''}" style="--lvl:${level}"><span class="dsdau${it.num === null ? ' dscham' : ''}${tich ? ' dstich' : ''}">${esc(mark)}</span><span class="dsthan">${link(it.text)}</span></span>`);
    } else if (dsLaKe(line)){
      level = -1;
      out.push('<span class="dske" role="separator"></span>');
    } else if (level >= 0 && /^\s+\S/.test(line)){
      out.push(`<span class="dsnoi" style="--lvl:${level}">${link(line.trim())}</span>`);
    } else {
      if (!line.trim() || !/^\s/.test(line)) level = -1;
      out.push(`<span class="dsdong">${line ? link(line) : '\u200b'}</span>`);
    }
  });
  return `<span class="dskhoi">${out.join('')}</span>`;
}
