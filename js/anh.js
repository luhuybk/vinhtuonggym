/* Vẽ bảng lương thành một tấm ảnh PNG để gửi cho nhân viên.

   Vẽ tay bằng canvas chứ không mượn thư viện: app này chặn tải mã từ bên
   ngoài, mà bảng lương thì chỉ có mấy dòng chữ và số — vẽ tay còn nhẹ hơn
   và ảnh ra đúng ý mình, không phụ thuộc trình duyệt hiển thị thế nào.

   Ảnh nền sáng, chữ đen: nhân viên hay lưu vào máy rồi mở lại bằng trình
   xem ảnh, nền tối in ra giấy thì tốn mực mà đọc không rõ.                */

function veBangLuong(d, tenQuan){
  const R  = Math.min(window.devicePixelRatio || 1, 2);   // nét trên màn hình retina
  const W  = 720;
  const le = 32;
  const dongCao = 44;

  const so = n => (n || 0).toLocaleString('vi-VN', {maximumFractionDigits: 1});
  const thang = (() => {
    const [y, m] = d.month.split('-');
    return `Tháng ${Number(m)}/${y}`;
  })();

  const H = 150 + dongCao * (d.rows.length + 1) + 96;

  const cv = document.createElement('canvas');
  cv.width = W * R; cv.height = H * R;
  const c = cv.getContext('2d');
  c.scale(R, R);
  const font = (px, dam) => c.font =
    `${dam ? '700 ' : ''}${px}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;

  /* nền */
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#1f2b46'; c.fillRect(0, 0, W, 92);

  /* đầu trang */
  c.fillStyle = '#ffffff'; font(22, true);
  const tieuDe = 'BẢNG LƯƠNG';
  c.fillText(tieuDe, le, 40);

  /* Người làm hai bên nhận hai tấm ảnh. Không ghi rõ tấm này của bên nào
     thì hai tấm trông y hệt nhau, chỉ khác mấy con số — và người nhận
     không có cách nào biết mình đang xem cái nào. */
  if (d.split && d.department){
    const w = c.measureText(tieuDe).width;
    font(13, true);
    const nhan = d.department.toUpperCase();
    const nw = c.measureText(nhan).width;
    c.fillStyle = 'rgba(255,255,255,.16)';
    c.fillRect(le + w + 12, 22, nw + 20, 24);
    c.fillStyle = '#ffffff';
    c.fillText(nhan, le + w + 22, 39);
  }

  c.fillStyle = '#c7d3ea'; font(15);
  c.fillText(`${d.employee.name}  ·  ${thang}`, le, 68);
  if (tenQuan){
    c.textAlign = 'right';
    c.fillText(tenQuan, W - le, 68);
    c.textAlign = 'left';
  }

  /* cột: khoản | giá trị | hệ số | thành tiền */
  const x = {khoan: le, qty: 348, rate: 452, tien: W - le};
  let y = 128;

  c.fillStyle = '#5b6b8a'; font(12, true);
  c.fillText('KHOẢN', x.khoan, y);
  c.textAlign = 'right';
  c.fillText('GIÁ TRỊ', x.qty, y);
  c.fillText('HỆ SỐ (K)',  x.rate, y);
  c.fillText('THÀNH TIỀN', x.tien, y);
  c.textAlign = 'left';

  y += 12;
  c.strokeStyle = '#dde3ee'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(le, y); c.lineTo(W - le, y); c.stroke();

  /* các dòng */
  for (const r of d.rows){
    y += dongCao;
    c.fillStyle = '#101828'; font(15, false);
    c.fillText(r.label || '—', x.khoan, y - 12);

    /* ghi chú nằm dưới tên khoản, chữ nhỏ — đây là chỗ giải thích vì sao
       có khoản này, nhân viên hỏi lại thì đã có sẵn câu trả lời trong ảnh */
    if (r.note){
      c.fillStyle = '#7a879e'; font(12);
      const gc = r.note.length > 42 ? r.note.slice(0, 41) + '…' : r.note;
      c.fillText(gc, x.khoan, y + 5);
    }

    c.textAlign = 'right';
    c.fillStyle = '#5b6b8a'; font(14);
    /* Chuyên cần: 1/0 đọc không ra nghĩa — ghi thẳng đạt hay không. */
    c.fillText(r.source === 'cc' ? (r.qty ? 'Đạt' : 'Không đạt') : (r.qty ? so(r.qty) : '—'), x.qty, y - 12);
    c.fillText(r.rate ? so(r.rate) : '—', x.rate, y - 12);
    c.fillStyle = '#101828'; font(15, true);
    c.fillText(r.amount ? tienLuong(r.amount) : '—', x.tien, y - 12);
    c.textAlign = 'left';

    c.strokeStyle = '#eef1f6';
    c.beginPath(); c.moveTo(le, y + 14); c.lineTo(W - le, y + 14); c.stroke();
  }

  /* tổng */
  y += dongCao + 6;
  c.fillStyle = '#f4f6fa';
  c.fillRect(le, y - 30, W - le * 2, 52);
  c.fillStyle = '#101828'; font(16, true);
  c.fillText('TỔNG LƯƠNG', le + 16, y);
  c.textAlign = 'right';
  font(24, true); c.fillStyle = '#1a7f4b';
  c.fillText(tienLuong(d.total), x.tien - 16, y + 3);
  c.textAlign = 'left';

  /* chân trang */
  c.fillStyle = '#98a3b8'; font(11.5);
  /* Giờ của ĐÚNG bảng này, không phải tổng cả tháng — nhân viên đối chiếu
     con số ở đây với dòng lương cứng ngay phía trên. */
  c.fillText(d.split
    ? (d.tab_hours === null ? 'Khoản không tính theo giờ'
       : `Giờ công bên ${d.department}: ${so(d.tab_hours)} giờ`)
    : `Giờ công tháng này: ${so(d.hours)} giờ`, le, H - 34);
  c.textAlign = 'right';
  c.fillText('Lập lúc ' + new Date().toLocaleString('vi-VN',
    {hour:'2-digit', minute:'2-digit', day:'2-digit', month:'2-digit', year:'numeric'}),
    W - le, H - 34);
  c.textAlign = 'left';

  return cv;
}

/* Đưa ảnh cho người dùng. Ưu tiên bảng chia sẻ của máy (gửi thẳng sang
   Zalo, Messenger…); máy tính để bàn không có thì rơi về tải file. */
async function guiAnh(canvas, tenFile){
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('Không tạo được ảnh.');

  const file = new File([blob], tenFile, {type: 'image/png'});
  if (navigator.canShare && navigator.canShare({files: [file]})){
    try{
      await navigator.share({files: [file], title: tenFile});
      return 'shared';
    }catch(e){
      /* Người dùng bấm huỷ bảng chia sẻ — đừng coi là lỗi, cũng đừng
         âm thầm tải file về, họ vừa nói "thôi". */
      if (e && e.name === 'AbortError') return 'cancelled';
    }
  }

  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = tenFile;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return 'downloaded';
}
