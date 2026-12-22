<?php
/* ============================================================
   gym.php — hội viên, gói tập, quầy bán hàng, chốt ca.

   index.php chuyển sang đây mọi lệnh nó không tự xử lý, nên các biến
   $action, $req và hàm out(), inp() đã có sẵn.

   Tiền ở file này là ĐỒNG, số nguyên. Giao diện lo việc đổi "265" thành
   265000 — máy chủ chỉ nhận số đã đổi xong và không đoán gì thêm.
   ============================================================ */
declare(strict_types=1);

/* ---------------- phụ trợ ---------------- */

/* Bỏ dấu tiếng Việt, chữ thường, gộp khoảng trắng. Lưu sẵn vào members.
   name_kd để tìm "nguyen thi lan" hay "Nguyễn Thị Lan" đều ra một người —
   lễ tân gõ vội thì chẳng ai gõ dấu.

   Bỏ cả dấu dạng tổ hợp (\p{Mn}): chữ dán từ máy Mac hay từ file Excel
   có khi là "a" + dấu sắc rời, nhìn y hệt "á" nhưng không khớp bảng tra. */
function gKhongDau(string $s): string {
  static $map = null;
  if ($map === null) {
    $map = [];
    $nhom = [
      'a' => 'àáạảãâầấậẩẫăằắặẳẵ', 'e' => 'èéẹẻẽêềếệểễ', 'i' => 'ìíịỉĩ',
      'o' => 'òóọỏõôồốộổỗơờớợởỡ', 'u' => 'ùúụủũưừứựửữ', 'y' => 'ỳýỵỷỹ', 'd' => 'đ',
    ];
    foreach ($nhom as $k => $chu)
      foreach (preg_split('//u', $chu, -1, PREG_SPLIT_NO_EMPTY) as $c) $map[$c] = $k;
  }
  $s = mb_strtolower($s, 'UTF-8');
  $s = preg_replace('/\p{Mn}/u', '', strtr($s, $map));
  return trim(preg_replace('/\s+/u', ' ', $s));
}

function gNgay(string $s): bool {
  return (bool)preg_match('/^\d{4}-\d{2}-\d{2}$/', $s) && strtotime($s) !== false;
}

/* Số ngày còn lại tới ngày hết hạn. 0 = hết hạn hôm nay, âm = đã quá. */
function gConLai(string $end): ?int {
  if ($end === '') return null;
  return (int)round((strtotime($end) - strtotime(shToday())) / 86400);
}

function gLaQuanLy(array $u): bool { return in_array($u['role'], ['manager', 'owner'], true); }

function gPhuongThuc($v): string { return $v === 'transfer' ? 'transfer' : 'cash'; }

/* Chép ngày hết hạn xa nhất về hồ sơ hội viên. Gọi sau MỌI lần thêm, sửa,
   xoá gói — quên một chỗ là danh sách "sắp hết hạn" nói sai. */
function gMemberRefresh(int $mid): void {
  $st = db()->prepare('SELECT end_date FROM memberships
                        WHERE member_id = ? ORDER BY end_date DESC, id DESC LIMIT 1');
  $st->execute([$mid]);
  $end = (string)($st->fetchColumn() ?: '');
  /* Tên gói lấy từ GÓI TẬP gần nhất, không lấy từ dịch vụ: khách "1 tháng
     HSSV" được tặng 7 ngày thì vẫn là khách 1 tháng HSSV, không phải khách
     "Tặng buổi tập" — lúc gia hạn còn chọn sẵn đúng gói cũ. */
  $st = db()->prepare("SELECT package_name FROM memberships WHERE member_id = ? AND kind = 'goi'
                        ORDER BY end_date DESC, id DESC LIMIT 1");
  $st->execute([$mid]);
  $ten = (string)($st->fetchColumn() ?: '');
  $st = db()->prepare("SELECT hold_from, hold_to FROM memberships WHERE member_id = ? AND kind = 'baoluu'
                        ORDER BY hold_to DESC, id DESC LIMIT 1");
  $st->execute([$mid]);
  $h = $st->fetch() ?: ['hold_from' => '', 'hold_to' => ''];
  db()->prepare('UPDATE members SET end_date = ?, package_name = ?, hold_from = ?, hold_to = ? WHERE id = ?')
      ->execute([$end, $ten, $h['hold_from'], $h['hold_to'], $mid]);
}

/* Số ngày gõ kiểu "31+30+31+7" thì cộng lại. Trả [số ngày, chữ gốc]. */
function gDocSoNgay($v): array {
  $t = preg_replace('/\s+/', '', (string)$v);
  if (preg_match('/^\d+(\+\d+)*$/', $t)) {
    $tong = array_sum(array_map('intval', explode('+', $t)));
    return [$tong, strpos($t, '+') !== false ? $t : ''];
  }
  return [(int)$t, ''];
}

/* Số điện thoại khách chỉ chủ / quản lý xem đủ. Máy quầy (và nhân viên)
   chỉ thấy 2 số đầu + 4 số cuối: 0912345678 → 09••••5678. Che ngay ở máy
   chủ, không phải ở giao diện — che ở giao diện thì mở công cụ trình duyệt
   là thấy hết. Gõ đủ số vào ô tìm vẫn tìm ra như thường. */
function gXemDuSo(): bool {
  static $co = null;
  if ($co === null) { $u = shCurrentUser(); $co = $u && gLaQuanLy($u); }
  return $co;
}
function gAnSo(string $p): string {
  $n = strlen($p);
  if ($n <= 6) return $n > 4 ? str_repeat('•', $n - 4) . substr($p, -4) : $p;
  return substr($p, 0, 2) . str_repeat('•', $n - 6) . substr($p, -4);
}

/* ----- ảnh chân dung + vân tay ----- */

/* Ảnh gửi lên phải là data URL JPEG/PNG/WEBP đã thu nhỏ ở máy (~30KB). */
/* Cất ảnh hiện tại của khách vào thùng ảnh cũ trước khi xoá / chụp đè. */
function gCatAnhCu(int $mid, string $why, int $uid): void {
  db()->prepare("INSERT INTO member_photos_old (member_id, photo, source, taken_at, why, employee_id, created_at)
                 SELECT member_id, photo, source, created_at, ?, ?, ? FROM member_photos WHERE member_id = ?")
      ->execute([$why, $uid, time(), $mid]);
  db()->prepare('DELETE FROM member_photos_old WHERE created_at < ?')->execute([time() - 90 * 86400]);
}

/* Chuyển mẫu vân tay (member, ngón) đang dùng vào thùng trước khi đè / xoá. */
function gCatVanTayCu(int $mid, int $ngon, string $why, array $u, string $status): void {
  $staff = gLaQuanLy($u) ? 0 : 1;
  db()->prepare("INSERT INTO member_fps_old (member_id, finger, fir, source, taken_by, taken_at, why, by_staff, employee_id, created_at, status)
                 SELECT member_id, finger, fir, source, employee_id, created_at, ?, ?, ?, ?, ? FROM member_fps WHERE member_id = ? AND finger = ?")
      ->execute([$why, $staff, (int)$u['id'], time(), $status, $mid, $ngon]);
  db()->prepare("DELETE FROM member_fps_old WHERE created_at < ? AND status <> ''")->execute([time() - 90 * 86400]);
}

/* Máy quầy được lấy lại (đè) bao nhiêu mẫu vân tay mỗi ngày — chặn chuyện
   phá hàng loạt. Quá số này thì nhờ chủ / quản lý. Đổi bằng settings
   'fp_retake_limit'. */
function gLuotLayLaiCon(): int {
  $gh = db()->query("SELECT value FROM settings WHERE key = 'fp_retake_limit'")->fetchColumn();
  $gh = $gh === false ? 3 : max(0, (int)$gh);
  $st = db()->prepare("SELECT COUNT(*) FROM member_fps_old WHERE why = 'lay_lai' AND by_staff = 1 AND created_at >= ?");
  $st->execute([strtotime(shToday() . ' 00:00:00')]);
  return max(0, $gh - (int)$st->fetchColumn());
}

function gAnhHopLe(string $a): bool {
  return strlen($a) <= 600000 && (bool)preg_match('#^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$#', $a);
}
/* Mẫu vân tay SecuBSP dạng chữ: base64 của SecuGen, có dấu * thay padding. */
function gFirHopLe(string $f): bool {
  return strlen($f) >= 100 && strlen($f) <= 12000 && (bool)preg_match('#^[A-Za-z0-9+/*=]+$#', $f);
}
function gVanTay(int $mid): array {
  $st = db()->prepare('SELECT f.finger, f.source, f.created_at, e.name who FROM member_fps f
                         LEFT JOIN employees e ON e.id = f.employee_id WHERE f.member_id = ? ORDER BY f.finger');
  $st->execute([$mid]);
  return array_map(function ($r) {
    return ['finger' => (int)$r['finger'], 'source' => $r['source'], 'at' => (int)$r['created_at'], 'who' => $r['who']];
  }, $st->fetchAll());
}

/* Máy quầy + chủ / quản lý mới đụng tới mẫu vân tay (điện thoại nhân viên thì không). */
function gVaiQuay(): array {
  $u = shRequireUser();
  if (!in_array($u['role'], ['counter', 'manager', 'owner'], true))
    out(['ok' => false, 'error' => 'Vân tay chỉ dùng ở máy quầy.'], 403);
  return $u;
}
/* Dấu phiên bản của bộ mẫu: đổi khi thêm / xoá mẫu, khi có khách gia hạn
   (thứ tự ưu tiên đổi) và mỗi ngày mới. Máy quầy so dấu này để biết có
   phải tải lại mẫu không. */
function gFpVersion(): string {
  $a = db()->query('SELECT COUNT(*), COALESCE(MAX(id), 0), COALESCE(SUM(id), 0) FROM member_fps')->fetch(PDO::FETCH_NUM);
  $st = db()->prepare('SELECT COALESCE(SUM(id), 0) FROM members WHERE end_date >= ?');
  $st->execute([shToday()]);
  return substr(sha1(shToday() . '|' . implode('|', $a) . '|' . $st->fetchColumn()), 0, 12);
}

/* ----- đợt 4: tập quá hạn, công nợ, thẻ HSSV ----- */

function gSoQuaHan(): int { return max(1, (int)shSetting('gym_overdue_max', '3')); }

/* Những lần khách tập khi đã hết hạn (chỉ tính khi đang hết hạn). Gia hạn
   xong thì end_date lùi ra sau các ngày đó, tự hết tính. */
function gQuaHan(array $m): ?array {
  $het = (string)$m['end_date'];
  if ($het === '' || $het > shToday()) return null;
  $st = db()->prepare('SELECT id, day, extra FROM overdue_visits WHERE member_id = ? AND day >= ? ORDER BY day');
  $st->execute([(int)$m['id'], $het]);
  $ds = array_map(function ($r) { return ['id' => (int)$r['id'], 'day' => $r['day'], 'extra' => (int)$r['extra']]; },
                  $st->fetchAll());
  $cuoi = $ds ? $ds[count($ds) - 1]['day'] : '';
  return ['n' => count($ds), 'max' => gSoQuaHan(), 'first' => $ds ? $ds[0]['day'] : '', 'days' => $ds,
          'today' => $cuoi === shToday()];
}

/* Huỷ một đơn ghi nợ mà khách đã trả tiền cho nó rồi thì số nợ thành âm —
   quán đang giữ tiền của khách mà không màn nào nói ra. Bắt gỡ lần trả trước. */
function gNoAm(array $don): string {
  $con = gNo((int)$don['member_id']);
  if ($con - (int)$don['total'] >= 0) return '';
  return 'Khách đã trả nợ cho đơn này rồi (còn nợ ' . number_format($con, 0, ',', '.') . 'đ, đơn '
       . number_format((int)$don['total'], 0, ',', '.') . 'đ). Bỏ lần trả nợ trước rồi mới huỷ đơn được.';
}

/* Khách còn nợ bao nhiêu: đơn ghi nợ − các lần trả. */
function gNo(int $mid): int {
  $st = db()->prepare("SELECT COALESCE((SELECT SUM(total) FROM sales WHERE member_id = ? AND method = 'debt'), 0)
                            - COALESCE((SELECT SUM(amount) FROM debt_payments WHERE member_id = ?), 0)");
  $st->execute([$mid, $mid]);
  return (int)$st->fetchColumn();
}

/* Gói HSSV = gói nằm trong mục (hoặc có tên) "Học sinh", "Sinh viên",
   "HSSV". Đặt đúng mục ở màn Gói tập là đủ, không phải bật thêm gì. */
function gLaGoiHssv(array $g): bool {
  return (bool)preg_match('/hoc sinh|sinh vien|hssv/', gKhongDau(($g['grp'] ?? '') . ' ' . $g['name']));
}

/* Gói "chỉ khách mới": giá khuyến mãi cho người đăng ký LẦN ĐẦU, mỗi người
   một lần. Lần đầu chạy sau khi có cột new_only thì tự đánh dấu các gói nằm
   trong mục có chữ "khách mới" hoặc tên có "lần đầu" — từ đó chủ bật / tắt
   bằng ô "khách mới" ở màn Gói tập. */
function gDanhDauKhachMoi(): void {
  $pdo = db();
  if ($pdo->query("SELECT value FROM settings WHERE key = 'seed_new_only'")->fetchColumn()) return;
  $sua = $pdo->prepare('UPDATE packages SET new_only = 1 WHERE id = ?');
  foreach ($pdo->query("SELECT id, name, grp FROM packages WHERE kind = 'goi'")->fetchAll() as $g)
    if (preg_match('/khach moi/', gKhongDau($g['grp'])) || preg_match('/lan dau/', gKhongDau($g['name'])))
      $sua->execute([(int)$g['id']]);
  $pdo->exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('seed_new_only', '1')");
}

/* Gói "tập thử" (vé 1 buổi…): khách mua rồi vẫn tính là khách mới, được
   mua gói khuyến mãi khách mới. Lần đầu tự đánh dấu gói 1 ngày có giá và gói
   có chữ "tập thử / dùng thử"; sau đó chủ bật / tắt bằng ô "tập thử". */
function gDanhDauTapThu(): void {
  $pdo = db();
  if ($pdo->query("SELECT value FROM settings WHERE key = 'seed_trial'")->fetchColumn()) return;
  $sua = $pdo->prepare('UPDATE packages SET trial = 1 WHERE id = ?');
  foreach ($pdo->query("SELECT id, name, days, price FROM packages WHERE kind = 'goi' AND new_only = 0")->fetchAll() as $g)
    if (((int)$g['days'] === 1 && (int)$g['price'] > 0) || preg_match('/(tap|dung) thu/', gKhongDau($g['name'])))
      $sua->execute([(int)$g['id']]);
  $pdo->exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('seed_trial', '1')");
}

/* Số lượt đăng ký THẬT của hội viên — bỏ các lượt gói tập thử. Dòng nhập từ
   piGym không có package_id nên khớp thêm theo tên gói. */
function gSoLuotThat(int $mid): int {
  $st = db()->prepare('SELECT COUNT(*) FROM memberships ms WHERE ms.member_id = ?
                         AND NOT EXISTS (SELECT 1 FROM packages p WHERE p.trial = 1 AND p.kind = \'goi\'
                                           AND (p.id = ms.package_id OR p.name = ms.package_name))');
  $st->execute([$mid]);
  return (int)$st->fetchColumn();
}

/* Vì sao hội viên này KHÔNG được mua giá khách mới ('' = được). Lễ tân bán
   giá khuyến mãi cho khách cũ rồi thu đủ giá thường là ăn chênh lệch — nên
   chặn ở máy chủ:
   - đã có bất kỳ lượt gói / dịch vụ nào (kể cả lịch sử nhập từ piGym);
   - không có số điện thoại thật, hoặc số đó đã nằm ở hồ sơ khác — tạo hồ
     sơ mới cho khách cũ để lách thì phải bịa số;
   - trùng họ tên với một hội viên cũ đã từng tập. Hai người khác nhau trùng
     tên thì quản lý bán (quản lý tự đặt giá được). */
function gKhongPhaiKhachMoi(array $m): string {
  $pdo = db();
  if (gSoLuotThat((int)$m['id']) > 0) return 'Khách này đã từng đăng ký gói ở quán (ngoài gói tập thử) — giá khách mới chỉ áp dụng lần đầu.';
  $so = (string)$m['phone'];
  if (!preg_match('/^0\d{9}$/', $so)) return 'Gói khách mới cần số điện thoại thật của khách (10 số) — thêm số vào hồ sơ trước.';
  $st = $pdo->prepare('SELECT name FROM members WHERE phone = ? AND id <> ? LIMIT 1');
  $st->execute([$so, (int)$m['id']]);
  if (($ten = $st->fetchColumn()) !== false) return "Số điện thoại này đã có ở hồ sơ khác ($ten) — không phải khách mới.";
  $st = $pdo->prepare('SELECT mb.name, mb.phone FROM members mb
                        WHERE mb.name_kd = ? AND mb.id <> ? AND EXISTS (SELECT 1 FROM memberships x WHERE x.member_id = mb.id
                          AND NOT EXISTS (SELECT 1 FROM packages p WHERE p.trial = 1 AND p.kind = \'goi\'
                                            AND (p.id = x.package_id OR p.name = x.package_name))) LIMIT 1');
  $st->execute([(string)$m['name_kd'], (int)$m['id']]);
  if ($cu = $st->fetch())
    return 'Trùng tên với hội viên cũ ' . $cu['name'] . ($cu['phone'] !== '' ? ' (số đuôi ' . substr($cu['phone'], -4) . ')' : '')
         . '. Nếu đúng là hai người khác nhau, nhờ quản lý bán gói này.';
  return '';
}

/* Tình trạng thẻ HSSV: '' chưa có | pending chờ duyệt | ok | expired (đã
   duyệt nhưng quá ngày hiệu lực) | rejected. */
function gTheHssv(array $m): array {
  $tt = (string)$m['student'];
  if ($tt === 'ok' && $m['student_until'] !== '' && $m['student_until'] < shToday()) $tt = 'expired';
  return ['status' => $tt, 'until' => (string)$m['student_until'], 'note' => (string)$m['student_note']];
}

function gMemberRow(array $m): array {
  $an = !gXemDuSo() && $m['phone'] !== '';
  return [
    'id' => (int)$m['id'], 'name' => $m['name'], 'phone' => $an ? gAnSo((string)$m['phone']) : $m['phone'],
    'phone_hidden' => $an ? 1 : 0,
    'fp_code' => $m['fp_code'], 'kind' => $m['kind'], 'note' => $m['note'],
    'no_fp' => (int)$m['no_fp'],
    'end_date' => $m['end_date'], 'package_name' => $m['package_name'],
    'left' => gConLai((string)$m['end_date']),
    /* Đang bảo lưu = hôm nay nằm trong khoảng nghỉ. */
    'hold_to' => ($m['hold_from'] !== '' && $m['hold_from'] <= shToday() && shToday() < $m['hold_to'])
                 ? $m['hold_to'] : '',
    'hold_from' => $m['hold_from'],
    'od'        => gQuaHan($m),
    'debt'      => gNo((int)$m['id']),
    'debt_ok'   => (int)$m['debt_ok'],
    'debt_limit'=> (int)$m['debt_limit'],
    'student'   => gTheHssv($m),
  ];
}

/* Két đang mở: mọi khoản chưa chốt (close_id IS NULL) cộng với tiền ca
   trước để lại. Đây là con số người chốt ca phải đếm ra được. */
function gDrawer(): array {
  $pdo  = db();
  $last = $pdo->query('SELECT c.*, e.name who FROM shift_closes c LEFT JOIN employees e ON e.id = c.employee_id
                        ORDER BY c.closed_at DESC, c.id DESC LIMIT 1')->fetch();
  $so   = function (string $sql) use ($pdo): int { return (int)$pdo->query($sql)->fetchColumn(); };

  $d = [
    'opening_cash'    => $last ? (int)$last['handover_cash'] : 0,
    'last_close'      => $last ? ['id' => (int)$last['id'], 'shift_name' => $last['shift_name'], 'who' => $last['who'],
                                  'shift_id' => (int)$last['shift_id'], 'mid' => (int)$last['mid'], 'rut' => (int)$last['rut'],
                                  'work_date' => $last['work_date'], 'closed_at' => (int)$last['closed_at']] : null,
    'sales_cash'      => $so("SELECT COALESCE(SUM(total),0) FROM sales WHERE close_id IS NULL AND method = 'cash'"),
    'sales_transfer'  => $so("SELECT COALESCE(SUM(total),0) FROM sales WHERE close_id IS NULL AND method = 'transfer'"),
    'member_cash'     => $so("SELECT COALESCE(SUM(price),0) FROM memberships WHERE close_id IS NULL AND method = 'cash'"),
    'member_transfer' => $so("SELECT COALESCE(SUM(price),0) FROM memberships WHERE close_id IS NULL AND method = 'transfer'"),
    'expense_cash'    => $so("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE close_id IS NULL AND kind = 'chi'"),
    'income_cash'     => $so("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE close_id IS NULL AND kind = 'thu'"),
    /* Chủ chỉnh tiền đầu ca từ xa: két lệch vài chục nghìn mà chủ đã xác
       nhận là ổn thì sửa luôn số đầu ca, người sau đếm vào là khớp. */
    'adjust_cash'     => $so("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE close_id IS NULL AND kind = 'dc'"),
    /* Khách trả nợ: tiền vào két như mọi khoản thu. Bán ghi nợ thì chưa có
       đồng nào vào két — chỉ hiện để biết. */
    'debt_cash'       => $so("SELECT COALESCE(SUM(amount),0) FROM debt_payments WHERE close_id IS NULL AND method = 'cash'"),
    'debt_transfer'   => $so("SELECT COALESCE(SUM(amount),0) FROM debt_payments WHERE close_id IS NULL AND method = 'transfer'"),
    'debt_sale'       => $so("SELECT COALESCE(SUM(total),0) FROM sales WHERE close_id IS NULL AND method = 'debt'"),
    'open_adjust'     => $so("SELECT COALESCE(SUM(cash_counted - cash_expected),0) FROM shift_checks
                               WHERE close_id IS NULL AND kind = 'open'"),
    /* Hàng không thu tiền và khoản quầy vừa báo nhầm: không có đồng nào
       trong két, chỉ hiện cho người đếm két và quản lý biết. */
    'free_n'          => $so("SELECT COALESCE(SUM(i.qty),0) FROM sale_items i JOIN sales s ON s.id = i.sale_id
                               WHERE s.close_id IS NULL AND s.method = 'free'"),
    'free_value'      => $so("SELECT COALESCE(SUM(i.qty * i.price),0) FROM sale_items i JOIN sales s ON s.id = i.sale_id
                               WHERE s.close_id IS NULL AND s.method = 'free'"),
    'void_n'          => $so("SELECT COUNT(*) FROM void_requests WHERE close_id IS NULL AND status IN ('pending','ok')"),
    'void_sum'        => $so("SELECT COALESCE(SUM(amount),0) FROM void_requests WHERE close_id IS NULL AND status IN ('pending','ok')"),
    'count'           => $so('SELECT (SELECT COUNT(*) FROM sales WHERE close_id IS NULL)
                                   + (SELECT COUNT(*) FROM memberships WHERE close_id IS NULL)
                                   + (SELECT COUNT(*) FROM expenses WHERE close_id IS NULL)
                                   + (SELECT COUNT(*) FROM debt_payments WHERE close_id IS NULL)'),
  ];
  $d['opened_at'] = $last ? (int)$last['closed_at']
    : ($so('SELECT MIN(t) FROM (SELECT MIN(created_at) t FROM sales WHERE close_id IS NULL
            UNION ALL SELECT MIN(created_at) FROM memberships WHERE close_id IS NULL
            UNION ALL SELECT MIN(created_at) FROM expenses WHERE close_id IS NULL)') ?: null);
  /* Tiền mặc định: tối nào quản lý cũng rút két, để lại một khoản tuỳ ý
     cho sáng mai thối tiền. Đây là khoản để lại ở lần rút gần nhất — màn rút
     két gợi ý sẵn số này. */
  $d['float_cash'] = $so('SELECT COALESCE((SELECT handover_cash FROM shift_closes WHERE rut = 1
                                           ORDER BY closed_at DESC, id DESC LIMIT 1), 0)');
  $d['expected_cash'] = $d['opening_cash'] + $d['adjust_cash'] + $d['open_adjust']
                      + $d['sales_cash'] + $d['member_cash'] + $d['debt_cash'] + $d['income_cash'] - $d['expense_cash'];
  $d['transfer']      = $d['sales_transfer'] + $d['member_transfer'] + $d['debt_transfer'];

  /* Ca này đã có người nhận chưa — quầy hiện nút "Nhận ca" khi chưa. */
  $st = $pdo->query("SELECT c.id, c.shift_id, c.shift_name, c.at, c.cash_expected, c.cash_counted, c.employee_id, e.name who
                       FROM shift_checks c LEFT JOIN employees e ON e.id = c.employee_id
                      WHERE c.close_id IS NULL AND c.kind = 'open' ORDER BY c.at DESC LIMIT 1");
  $nhan = $st->fetch();
  $d['received'] = $nhan ? ['id' => (int)$nhan['id'], 'shift_id' => (int)$nhan['shift_id'],
                            'employee_id' => (int)$nhan['employee_id'],
                            'shift_name' => $nhan['shift_name'], 'at' => (int)$nhan['at'],
                            'who' => $nhan['who'], 'cash_diff' => (int)$nhan['cash_counted'] - (int)$nhan['cash_expected'],
                            'item_diff' => gSoLech((int)$nhan['id'])] : null;
  return $d;
}

/* Số món đếm lệch trong một lần đếm. */
function gSoLech(int $checkId): int {
  $st = db()->prepare('SELECT COUNT(*) FROM shift_check_items WHERE check_id = ? AND counted <> expected');
  $st->execute([$checkId]);
  return (int)$st->fetchColumn();
}

/* Những thứ phải đếm khi giao ca: hàng bán và đồ dùng có đánh dấu đếm. */
function gDoCanDem(): array {
  $rows = db()->query('SELECT id, name, category, stock, sell, sort FROM products
                        WHERE active = 1 AND count_shift = 1')->fetchAll();
  $rows = gXepTheoNhom($rows, gNhom('sp'), 'category');
  /* Hàng bán lên trước, đồ dùng của quán xuống cuối — giữ nguyên thứ tự mục. */
  $rows = array_merge(array_filter($rows, function ($r) { return (int)$r['sell'] === 1; }),
                      array_filter($rows, function ($r) { return (int)$r['sell'] !== 1; }));
  return array_map(function ($r) {
    return ['id' => (int)$r['id'], 'name' => $r['name'], 'category' => $r['category'],
            'stock' => (int)$r['stock'], 'sell' => (int)$r['sell']];
  }, $rows);
}

/* Ghi số đếm của một lần giao ca và đặt lại tồn kho theo số đếm.

   Đặt lại chứ không chỉ ghi chép: ca sáng thiếu một chai nước mà kho vẫn
   giữ số cũ thì ca chiều nhận ca cũng thấy thiếu đúng chai đó, rồi ca chiều
   chốt lại thấy thiếu lần nữa — một chai nước bị tính lệch ba lần. Đếm
   xong là số đếm thành số thật, lệch được ghi vào biên bản của đúng lần
   đếm đó và vào stock_moves. */
function gGhiDem(int $checkId, $items, string $nhan, int $uid): array {
  $lech = [];
  if (!is_array($items)) return $lech;
  $lay = db()->prepare('SELECT id, name, stock FROM products WHERE id = ?');
  $ins = db()->prepare('INSERT INTO shift_check_items (check_id, product_id, name, expected, counted) VALUES (?,?,?,?,?)');
  foreach ($items as $it) {
    if (!isset($it['counted']) || $it['counted'] === '' || $it['counted'] === null) continue;
    $lay->execute([(int)($it['id'] ?? 0)]);
    $p = $lay->fetch();
    if (!$p) continue;
    $dem = max(0, (int)$it['counted']);
    $cu  = (int)$p['stock'];
    $ins->execute([$checkId, (int)$p['id'], $p['name'], $cu, $dem]);
    if ($dem !== $cu) {
      db()->prepare('UPDATE products SET stock = ? WHERE id = ?')->execute([$dem, (int)$p['id']]);
      db()->prepare("INSERT INTO stock_moves (product_id, kind, qty, note, employee_id, created_at) VALUES (?,'giaoca',?,?,?,?)")
          ->execute([(int)$p['id'], $dem - $cu, $nhan, $uid, time()]);
      $lech[] = ['name' => $p['name'], 'expected' => $cu, 'counted' => $dem];
    }
  }
  return $lech;
}

/* Một lần đếm kèm danh sách món, cho biên bản. */
function gLanDem(array $c): array {
  $st = db()->prepare('SELECT name, expected, counted FROM shift_check_items WHERE check_id = ?');
  $st->execute([(int)$c['id']]);
  return [
    'id' => (int)$c['id'], 'kind' => $c['kind'], 'shift_name' => $c['shift_name'], 'at' => (int)$c['at'],
    'who' => $c['who'] ?? null, 'cash_expected' => (int)$c['cash_expected'], 'cash_counted' => (int)$c['cash_counted'],
    'note' => $c['note'],
    'items' => array_map(function ($r) {
      return ['name' => $r['name'], 'expected' => (int)$r['expected'], 'counted' => (int)$r['counted']];
    }, $st->fetchAll()),
  ];
}

/* Gói / dịch vụ đăng ký trong ca đang mở — để lúc chốt đối chiếu với piGym
   (lễ tân phải nhập cả hai bên, hay quên một bên). Gồm cả dịch vụ miễn phí
   (tặng ngày, bảo lưu): không qua két (close_id = 0) nhưng piGym vẫn phải có,
   không thì máy vân tay không cho khách vào. */
function gGoiTrongCa(int $tu): array {
  $st = db()->prepare("SELECT m.id, mb.name member, m.package_name, m.kind, m.price, m.method, m.created_at, e.name who
                         FROM memberships m JOIN members mb ON mb.id = m.member_id
                         LEFT JOIN employees e ON e.id = m.employee_id
                        WHERE m.close_id IS NULL OR (m.close_id = 0 AND m.method <> 'import' AND m.created_at >= ?)
                        ORDER BY m.created_at");
  $st->execute([$tu]);
  return array_map(function ($r) {
    return ['id' => (int)$r['id'], 'member' => $r['member'], 'package' => $r['package_name'], 'kind' => $r['kind'],
            'price' => (int)$r['price'], 'method' => $r['method'], 'at' => (int)$r['created_at'], 'who' => $r['who']];
  }, $st->fetchAll());
}

/* Các khoản trong một lần chốt (hoặc két đang mở khi $closeId = null),
   mới nhất lên đầu. */
function gDrawerItems(?int $closeId, array $u): array {
  $dk  = $closeId === null ? 'close_id IS NULL' : 'close_id = ' . (int)$closeId;
  $ql  = gLaQuanLy($u);
  $ra  = [];

  $sql = "SELECT s.id, s.total, s.method, s.created_at, s.employee_id, s.close_id, s.member_id, s.free_to, e.name who, mb.name member,
                 (SELECT SUM(qty * price) FROM sale_items WHERE sale_id = s.id) value,
                 (SELECT GROUP_CONCAT(name || ' ×' || qty, ', ') FROM sale_items WHERE sale_id = s.id) what
            FROM sales s LEFT JOIN employees e ON e.id = s.employee_id
            LEFT JOIN members mb ON mb.id = s.member_id WHERE s.$dk";
  foreach (db()->query($sql)->fetchAll() as $r)
    $ra[] = ['type' => 'sale', 'id' => (int)$r['id'], 'amount' => (int)$r['total'],
             'method' => $r['method'], 'at' => (int)$r['created_at'], 'who' => $r['who'],
             'what' => ($r['method'] === 'debt' ? 'Ghi nợ ' . $r['member'] . ': '
                        : ($r['method'] === 'free' ? $r['free_to'] . ': ' : '')) . (string)$r['what'],
             'value' => (int)$r['value'],
             'member_id' => $r['member_id'] !== null ? (int)$r['member_id'] : null,
             'can_del' => $ql, 'can_void' => !$ql && $r['close_id'] === null];

  $sql = "SELECT m.id, m.price, m.method, m.created_at, m.employee_id, m.close_id, m.package_name, m.pg_ok,
                 m.member_id, mb.name member, e.name who
            FROM memberships m JOIN members mb ON mb.id = m.member_id
            LEFT JOIN employees e ON e.id = m.employee_id WHERE m.$dk";
  foreach (db()->query($sql)->fetchAll() as $r)
    $ra[] = ['type' => 'member', 'id' => (int)$r['id'], 'amount' => (int)$r['price'],
             'method' => $r['method'], 'at' => (int)$r['created_at'], 'who' => $r['who'],
             'what' => $r['member'] . ' · ' . $r['package_name'], 'member_id' => (int)$r['member_id'],
             'pg_ok' => (int)$r['pg_ok'], 'can_del' => $ql, 'can_void' => !$ql && $r['close_id'] === null];

  $sql = "SELECT x.id, x.amount, x.reason, x.kind, x.created_at, x.employee_id, x.close_id, e.name who
            FROM expenses x LEFT JOIN employees e ON e.id = x.employee_id WHERE x.$dk";
  foreach (db()->query($sql)->fetchAll() as $r) {
    $kieu = $r['kind'] === 'thu' ? 'income' : ($r['kind'] === 'dc' ? 'adjust' : 'expense');
    $ra[] = ['type' => $kieu, 'id' => (int)$r['id'],
             'amount' => $kieu === 'expense' ? -(int)$r['amount'] : (int)$r['amount'],
             'method' => 'cash', 'at' => (int)$r['created_at'], 'who' => $r['who'],
             'what' => ($kieu === 'income' ? 'Thu vào: ' : ($kieu === 'adjust' ? 'Chỉnh tiền đầu ca: ' : 'Chi: ')) . $r['reason'],
             'can_del' => $ql || ($kieu !== 'adjust' && $r['close_id'] === null && (int)$r['employee_id'] === (int)$u['id'])];
  }

  $sql = "SELECT p.id, p.amount, p.method, p.created_at, p.employee_id, p.close_id, p.member_id, mb.name member, e.name who
            FROM debt_payments p JOIN members mb ON mb.id = p.member_id
            LEFT JOIN employees e ON e.id = p.employee_id WHERE p.$dk";
  foreach (db()->query($sql)->fetchAll() as $r)
    $ra[] = ['type' => 'debtpay', 'id' => (int)$r['id'], 'amount' => (int)$r['amount'],
             'method' => $r['method'], 'at' => (int)$r['created_at'], 'who' => $r['who'],
             'what' => $r['member'] . ' trả nợ', 'member_id' => (int)$r['member_id'],
             'can_del' => $ql, 'can_void' => !$ql && $r['close_id'] === null];

  $sql = "SELECT c.id, c.at, c.shift_name, c.cash_expected, c.cash_counted, e.name who
            FROM shift_checks c LEFT JOIN employees e ON e.id = c.employee_id
           WHERE c.kind = 'open' AND c.$dk";
  foreach (db()->query($sql)->fetchAll() as $r) {
    $l = (int)$r['cash_counted'] - (int)$r['cash_expected'];
    $n = gSoLech((int)$r['id']);
    $ra[] = ['type' => 'check', 'id' => (int)$r['id'], 'amount' => $l, 'method' => 'cash', 'at' => (int)$r['at'],
             'who' => $r['who'], 'can_del' => false,
             'what' => 'Nhận ca ' . $r['shift_name'] . ' — '
                     . ($l === 0 && $n === 0 ? 'khớp' : trim(($l ? 'tiền lệch' : '') . ($n ? " · $n món lệch" : ''), ' ·'))];
  }

  usort($ra, function ($a, $b) { return $b['at'] <=> $a['at']; });
  return $ra;
}

/* Cộng / trừ kho khi huỷ (hoặc trả về) một đơn đã bán lúc $tu. Sau lúc đó mà
   món này đã được ĐẾM lại (nhận / chốt ca, kiểm kho) thì tồn đang là số đếm
   thật trên kệ rồi — cộng thêm nữa là lệch đúng bằng số vừa cộng. */
function gKhoTra($pid, int $qty, int $tu): void {
  if ($pid === null || !$qty) return;
  $st = db()->prepare("SELECT 1 FROM shift_check_items i JOIN shift_checks c ON c.id = i.check_id WHERE i.product_id = ? AND c.at > ?
                       UNION ALL
                       SELECT 1 FROM stock_moves WHERE product_id = ? AND kind = 'kiem' AND created_at > ? LIMIT 1");
  $st->execute([(int)$pid, $tu, (int)$pid, $tu]);
  if ($st->fetchColumn()) return;
  db()->prepare('UPDATE products SET stock = stock + ? WHERE id = ?')->execute([$qty, (int)$pid]);
}

/* ---------------- một lượt bấm chỉ lưu một lần ---------------- */

function gKyLuot(): string { global $req; $r = $req; unset($r['rid']); return md5(json_encode($r)); }

/* Mở giao dịch cho một lệnh thu tiền. Mã lượt bấm này đã lưu rồi thì trả lại
   đúng kết quả lần trước và dừng (xem API.callMotLan bên giao diện). Xong
   việc thì gọi gXongLuot() — nó đóng giao dịch và trả lời. */
function gMoLuot(): void {
  $pdo = db();
  $pdo->beginTransaction();
  $rid = (string)inp('rid', '');
  if ($rid === '' || strlen($rid) > 80) return;
  $st = $pdo->prepare('SELECT sig, result FROM request_ids WHERE rid = ?');
  $st->execute([$rid]);
  $cu = $st->fetch();
  if (!$cu) return;
  $pdo->rollBack();
  if ($cu['sig'] !== gKyLuot())
    out(['ok' => false, 'code' => 'da_luu', 'error' => 'Lần bấm trước đã lưu rồi (mạng chậm nên màn hình chưa kịp báo). '
         . 'Xem lại danh sách trước, còn thiếu gì thì làm phiếu mới.'], 409);
  out(['lai' => 1] + json_decode($cu['result'], true));
}
function gXongLuot(array $kq): void {
  $pdo = db();
  $rid = (string)inp('rid', '');
  if ($rid !== '' && strlen($rid) <= 80) {
    $pdo->prepare('INSERT OR REPLACE INTO request_ids (rid, sig, result, created_at) VALUES (?,?,?,?)')
        ->execute([$rid, gKyLuot(), json_encode($kq, JSON_UNESCAPED_UNICODE), time()]);
    $pdo->prepare('DELETE FROM request_ids WHERE created_at < ?')->execute([time() - 3 * 86400]);
  }
  $pdo->commit();
  out($kq);
}

/* Dòng sắp xoá có đúng là dòng người ta đang nhìn không. SQLite cấp lại số id
   của dòng vừa xoá cho dòng mới: danh sách mở từ lâu mà bấm xoá thì có thể
   trúng đơn khác. Giao diện gửi kèm giờ tạo (at) để so. */
function gDungDong(array $r): void {
  if (inp('at') !== null && (int)inp('at') !== (int)$r['created_at'])
    out(['ok' => false, 'code' => 'cu', 'error' => 'Danh sách trên màn hình đã cũ — tải lại rồi thử lại.'], 409);
}

/* Giá trên màn hình khác giá đang bán (chủ vừa đổi giá, quầy mở trang từ hôm
   trước): dừng lại cho người bán nhìn số mới, đừng thu số cũ mà sổ ghi số mới. */
function gGiaDoi(string $ten, int $gia): void {
  out(['ok' => false, 'code' => 'gia_doi', 'price' => $gia,
       'error' => $ten . ' giờ là ' . number_format($gia, 0, ',', '.') . 'đ — giá vừa đổi. Xem lại số tiền rồi bấm lần nữa.'], 409);
}

/* Các gói mua nối nhau: gói sau bắt đầu đúng ngày gói trước hết. Sửa hay bỏ
   một gói ở giữa thì mọi gói nối sau nó phải dời theo bấy nhiêu ngày, không
   thì khách được lợi (hoặc mất) đúng số ngày đó. Trả về số gói đã dời. */
function gDoiChuoi(array $goc, string $hetCu, int $lech): int {
  if ($hetCu === '' || !$lech) return 0;
  $tim = db()->prepare('SELECT id, start_date, end_date FROM memberships
                         WHERE member_id = ? AND start_date = ? AND created_at >= ? AND id <> ? ORDER BY created_at, id');
  $sua = db()->prepare('UPDATE memberships SET start_date = ?, end_date = ? WHERE id = ?');
  $da = [(int)$goc['id'] => 1]; $moc = $hetCu; $n = 0;
  while (true) {
    $tim->execute([(int)$goc['member_id'], $moc, (int)$goc['created_at'], (int)$goc['id']]);
    $sau = null;
    foreach ($tim->fetchAll() as $r) if (!isset($da[(int)$r['id']])) { $sau = $r; break; }
    if (!$sau) return $n;
    $da[(int)$sau['id']] = 1; $n++;
    $sua->execute([shAddDays($sau['start_date'], $lech), shAddDays($sau['end_date'], $lech), (int)$sau['id']]);
    $moc = $sau['end_date'];
  }
}
function gSoNgayGiua(string $a, string $b): int { return (int)round((strtotime($b) - strtotime($a)) / 86400); }

/* ---------------- nhắc gia hạn ---------------- */

/* Lần nhắc gần nhất còn hiệu lực cho đúng cái hạn này. Đã hết hạn thì chỉ
   tính lần nhắc SAU ngày hết: nhắc trước đó là chuyện khác, giờ phải nhắc lại. */
function gNhacCuoi(int $memberId, string $end): ?array {
  static $st = null;
  if (!$st) $st = db()->prepare('SELECT n.created_at, e.name FROM renew_notes n LEFT JOIN employees e ON e.id = n.employee_id
                                  WHERE n.member_id = ? AND n.end_date = ? AND n.created_at >= ? ORDER BY n.created_at DESC, n.id DESC LIMIT 1');
  $st->execute([$memberId, $end, gConLai($end) > 0 ? 0 : strtotime($end . ' 00:00:00')]);
  $n = $st->fetch(); $st->closeCursor();
  return $n ? ['at' => (int)$n['created_at'], 'who' => (string)$n['name']] : null;
}

/* Khách sắp hết hạn (≤ 5 ngày) và vừa hết (≤ 14 ngày) mà chưa gia hạn. Bỏ
   khách mua vé vài buổi (gói dưới 7 ngày) và khách đang bảo lưu. nhac = lần
   nhắc gần nhất; khách đã hết hạn thì chỉ tính lần nhắc SAU ngày hết — nhắc
   trước đó mà họ vẫn chưa quay lại thì đáng nhắc thêm lần nữa. */
const NHAC_TRUOC = 5;
const NHAC_SAU   = 14;
function gNhacList(): array {
  $nay = shToday(); $pdo = db();
  $st = $pdo->prepare("SELECT m.id, m.name, m.phone, m.end_date, m.package_name, x.days,
                              (SELECT MAX(c.day) FROM checkins c WHERE c.member_id = m.id AND c.day >= ?) cuoi,
                              (SELECT COUNT(DISTINCT c.day) FROM checkins c WHERE c.member_id = m.id AND c.day >= ?) buoi,
                              (SELECT COUNT(*) FROM overdue_visits o WHERE o.member_id = m.id AND o.day >= m.end_date) qua
                         FROM members m
                         LEFT JOIN memberships x ON x.id = (SELECT y.id FROM memberships y WHERE y.member_id = m.id AND y.kind = 'goi'
                                                             ORDER BY y.end_date DESC, y.id DESC LIMIT 1)
                        WHERE m.end_date > ? AND m.end_date <= ? AND NOT (m.hold_from <> '' AND m.hold_from <= ? AND m.hold_to > ?)
                        ORDER BY m.end_date DESC, m.name_kd");
  $t30 = shAddDays($nay, -30);
  $st->execute([$t30, $t30, shAddDays($nay, -NHAC_SAU), shAddDays($nay, NHAC_TRUOC), $nay, $nay]);
  $ra = [];
  foreach ($st->fetchAll() as $r) {
    if ($r['days'] !== null && (int)$r['days'] < 7) continue;
    $con = gConLai((string)$r['end_date']);
    $ra[] = ['id' => (int)$r['id'], 'name' => $r['name'], 'phone' => $r['phone'], 'end_date' => $r['end_date'], 'left' => $con,
             'package_name' => (string)$r['package_name'], 'last' => (string)$r['cuoi'], 'visits' => (int)$r['buoi'], 'od' => (int)$r['qua'],
             'nhac' => gNhacCuoi((int)$r['id'], (string)$r['end_date'])];
  }
  /* Sắp hết: gấp nhất lên đầu. Đã hết: mới hết lên đầu (còn dễ gọi lại). */
  usort($ra, function ($a, $b) {
    $sa = $a['left'] > 0; $sb = $b['left'] > 0;
    if ($sa !== $sb) return $sa ? -1 : 1;
    return $sa ? $a['left'] <=> $b['left'] : $b['left'] <=> $a['left'];
  });
  return $ra;
}

/* ---------------- quầy báo nhầm ---------------- */

/* Loại khoản → bảng, cột tiền. */
function gNhamBang(string $kind): ?array {
  $b = ['sale' => ['sales', 'total'], 'member' => ['memberships', 'price'], 'debtpay' => ['debt_payments', 'amount']];
  return $b[$kind] ?? null;
}

/* Các khoản đã báo nhầm, theo một điều kiện. */
function gNhamDs(string $dk): array {
  return array_map(function ($r) {
    return ['id' => (int)$r['id'], 'kind' => $r['kind'], 'what' => $r['what'], 'amount' => (int)$r['amount'], 'method' => $r['method'],
            'member_id' => $r['member_id'] === null ? null : (int)$r['member_id'], 'reason' => $r['reason'],
            'holder' => $r['holder'] !== '' ? $r['holder'] : (string)$r['who'], 'sold_at' => (int)$r['sold_at'], 'at' => (int)$r['created_at'],
            'status' => $r['status'], 'decided_by' => $r['ai'], 'closed' => $r['close_id'] !== null, 'shift_name' => $r['ca']];
  }, db()->query("SELECT v.*, e.name who, d.name ai, c.shift_name ca FROM void_requests v
                    LEFT JOIN employees e ON e.id = v.employee_id LEFT JOIN employees d ON d.id = v.decided_by
                    LEFT JOIN shift_closes c ON c.id = v.close_id
                   WHERE $dk ORDER BY v.created_at DESC, v.id DESC")->fetchAll());
}

/* Nhấc một dòng ra khỏi sổ, cất nguyên vào void_requests. Gọi trong giao dịch. */
function gNhamCat(string $kind, array $r, string $ly, array $u): int {
  $pdo = db(); [$bang, $cot] = gNhamBang($kind);
  $id  = (int)$r['id']; $kem = [];
  if (!empty($r['member_id'])) {
    $st = $pdo->prepare('SELECT name FROM members WHERE id = ?');
    $st->execute([(int)$r['member_id']]);
    $khach = (string)$st->fetchColumn();
  } else $khach = '';
  if ($kind === 'sale') {
    $st = $pdo->prepare('SELECT product_id, name, price, cost, qty FROM sale_items WHERE sale_id = ?');
    $st->execute([$id]);
    $kem['items'] = $st->fetchAll();
    $mon = implode(', ', array_map(function ($i) { return $i['name'] . ' ×' . $i['qty']; }, $kem['items']));
    $what = ($r['method'] === 'debt' ? "Ghi nợ $khach: " : ($r['method'] === 'free' ? $r['free_to'] . ': ' : '')) . $mon;
    foreach ($kem['items'] as $i) gKhoTra($i['product_id'], (int)$i['qty'], (int)$r['created_at']);
  } elseif ($kind === 'member') {
    $what = $khach . ' · ' . $r['package_name'];
    /* Ảnh thẻ HSSV gắn với gói này: gỡ dây trước, kẻo SQLite cấp lại đúng số
       id đó cho gói bán sau thì thẻ nhảy sang khách khác. */
    $st = $pdo->prepare('SELECT id FROM member_cards WHERE membership_id = ?');
    $st->execute([$id]);
    $kem['cards'] = array_map('intval', $st->fetchAll(PDO::FETCH_COLUMN));
    $pdo->prepare('UPDATE member_cards SET membership_id = NULL WHERE membership_id = ?')->execute([$id]);
  } else $what = $khach . ' trả nợ';
  $pdo->prepare("DELETE FROM $bang WHERE id = ?")->execute([$id]);
  if ($kind === 'member') {
    /* Bấm hai lần thành hai gói nối nhau, báo nhầm gói trước: gói sau lùi về
       đúng chỗ gói trước. */
    gDoiChuoi($r, (string)$r['end_date'], -gSoNgayGiua((string)$r['start_date'], (string)$r['end_date']));
    gMemberRefresh((int)$r['member_id']);
  }
  $nhan = gDrawer()['received'];
  $pdo->prepare('INSERT INTO void_requests (kind, ref_id, data, what, amount, method, member_id, reason, holder, employee_id, close_id, sold_at, created_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      ->execute([$kind, $id, json_encode(['row' => $r] + $kem, JSON_UNESCAPED_UNICODE), mb_substr($what, 0, 300), (int)$r[$cot], $r['method'],
                 empty($r['member_id']) ? null : (int)$r['member_id'], $ly, $nhan ? (string)$nhan['who'] : '', (int)$u['id'],
                 $r['close_id'], (int)$r['created_at'], time()]);
  return (int)$pdo->lastInsertId();
}

/* Trả nguyên dòng về đúng ca cũ. Trả về câu lỗi, '' là xong. Gọi trong giao dịch. */
function gNhamTra(array $v): string {
  $pdo = db(); [$bang] = gNhamBang($v['kind']);
  $d = json_decode($v['data'], true); $r = $d['row'];
  $r['close_id'] = $v['close_id'];
  if (!empty($r['member_id'])) {
    $st = $pdo->prepare('SELECT 1 FROM members WHERE id = ?');
    $st->execute([(int)$r['member_id']]);
    if (!$st->fetchColumn()) return 'Hồ sơ khách này đã bị xoá nên không trả khoản về được.';
  }
  /* Chỗ cũ của gói đã có gói khác dời vào (hoặc khách đã gia hạn thêm): nối
     vào cuối hạn hiện tại — đủ số ngày khách mua, không chồng lên nhau. */
  if ($v['kind'] === 'member') {
    $st = $pdo->prepare('SELECT end_date FROM members WHERE id = ?');
    $st->execute([(int)$r['member_id']]);
    $het = (string)$st->fetchColumn();
    if ($r['start_date'] !== '' && $het > $r['start_date']) {
      $soNgay = gSoNgayGiua($r['start_date'], $r['end_date']);
      $r['start_date'] = $het; $r['end_date'] = shAddDays($het, $soNgay);
    }
  }
  /* Số id cũ có thể đã cấp cho đơn bán sau đó. */
  $st = $pdo->prepare("SELECT 1 FROM $bang WHERE id = ?");
  $st->execute([(int)$r['id']]);
  if ($st->fetchColumn()) unset($r['id']);
  $co = array_column($pdo->query("PRAGMA table_info($bang)")->fetchAll(), 'name');
  $r  = array_intersect_key($r, array_flip($co));
  $pdo->prepare("INSERT INTO $bang (" . implode(',', array_keys($r)) . ') VALUES (' . implode(',', array_fill(0, count($r), '?')) . ')')
      ->execute(array_values($r));
  $moi = $r['id'] ?? (int)$pdo->lastInsertId();
  if ($v['kind'] === 'sale') {
    $ins = $pdo->prepare('INSERT INTO sale_items (sale_id, product_id, name, price, cost, qty) VALUES (?,?,?,?,?,?)');
    $mon = $pdo->prepare('SELECT 1 FROM products WHERE id = ? AND created_at <= ?');
    foreach ($d['items'] ?? [] as $i) {
      $pid = $i['product_id'];
      if ($pid !== null) { $mon->execute([(int)$pid, (int)$v['sold_at']]); if (!$mon->fetchColumn()) $pid = null; }   // món đã xoá
      $ins->execute([$moi, $pid, $i['name'], (int)$i['price'], (int)$i['cost'], (int)$i['qty']]);
      gKhoTra($pid, -(int)$i['qty'], (int)$v['created_at']);
    }
  }
  if ($v['kind'] === 'member') {
    foreach ($d['cards'] ?? [] as $c)
      $pdo->prepare('UPDATE member_cards SET membership_id = ? WHERE id = ? AND membership_id IS NULL')->execute([$moi, (int)$c]);
    gMemberRefresh((int)$r['member_id']);
  }
  return '';
}

/* Gợi ý "ai lấy" cho hàng không thu tiền: ba nơi hay gặp + tên đã gõ gần đây. */
function gAiLay(): array {
  $ds = ['Phòng tóc', 'Phòng tập dùng', 'Tặng khách'];
  $st = db()->prepare("SELECT free_to, COUNT(*) n FROM sales WHERE method = 'free' AND free_to <> '' AND created_at > ?
                        GROUP BY free_to ORDER BY n DESC LIMIT 12");
  $st->execute([time() - 60 * 86400]);
  foreach ($st->fetchAll() as $r) if (!in_array($r['free_to'], $ds, true) && count($ds) < 9) $ds[] = $r['free_to'];
  return $ds;
}

/* Chỉ được xoá khoản còn nằm trong két chưa chốt, và là khoản của chính
   mình. Đã chốt rồi thì chỉ quản lý — xoá lúc đó không đổi được biên bản
   chốt nữa, nên ít nhất phải là người hiểu chuyện đó. */
function gDuocXoa(array $u, $closeId, $employeeId): void {
  if (gLaQuanLy($u)) return;
  if ($closeId !== null)
    out(['ok' => false, 'error' => 'Khoản này đã chốt ca rồi — nhờ quản lý xoá.'], 403);
  if ((int)$employeeId !== (int)$u['id'])
    out(['ok' => false, 'error' => 'Chỉ người nhập hoặc quản lý mới xoá được.'], 403);
}

/* Đọc ngày kiểu Việt: 2/12/2026, 02-12-26, 2026-12-02. Không đoán kiểu Mỹ. */
function gDocNgay(string $s): string {
  $s = trim($s);
  if (preg_match('/^(\d{4})-(\d{1,2})-(\d{1,2})/', $s, $m)) [$y, $mo, $d] = [(int)$m[1], (int)$m[2], (int)$m[3]];
  elseif (preg_match('/^(\d{1,2})[\/\.\-](\d{1,2})[\/\.\-](\d{2,4})$/', $s, $m)) {
    [$d, $mo, $y] = [(int)$m[1], (int)$m[2], (int)$m[3]];
    if ($y < 100) $y += 2000;
  } else return '';
  if (!checkdate($mo, $d, $y)) return '';
  return sprintf('%04d-%02d-%02d', $y, $mo, $d);
}

/* Một dòng dán từ Excel/Google Sheet. Cột nào là gì thì tự nhận ra: có
   dạng ngày là ngày hết hạn, toàn số dài là điện thoại, chữ đầu tiên là
   tên, chữ thứ hai là tên gói. Thứ tự cột trong sheet cũ thế nào cũng được. */
function gDocDong(string $line): array {
  $cot = strpos($line, "\t") !== false ? explode("\t", $line) : preg_split('/\s*[;,|]\s*/u', $line);
  $r = ['name' => '', 'phone' => '', 'fp_code' => '', 'end_date' => '', 'package' => '', 'error' => ''];
  foreach ($cot as $c) {
    $c = trim($c);
    if ($c === '') continue;
    $ngay = gDocNgay($c);
    if ($ngay !== '' && $r['end_date'] === '') { $r['end_date'] = $ngay; continue; }
    $so = preg_replace('/[\s\.\-+()]/', '', $c);
    if (preg_match('/^\d{9,12}$/', $so) && $r['phone'] === '') {
      /* Excel hay nuốt số 0 đầu: 0912345678 thành 912345678. */
      $r['phone'] = shPhone(strlen($so) === 9 ? '0' . $so : $so);
      continue;
    }
    /* Số ngắn (vài chữ số) là số thứ tự trên máy vân tay. */
    if (preg_match('/^\d{1,6}$/', $so) && $r['fp_code'] === '') { $r['fp_code'] = $so; continue; }
    if ($r['name'] === '') { $r['name'] = $c; continue; }
    if ($r['package'] === '') $r['package'] = $c;
  }
  if ($r['name'] === '') $r['error'] = 'không thấy tên';
  return $r;
}

/* Tổng theo ngày của một tháng. Gom bằng PHP chứ không bằng date() của
   SQLite: SQLite đọc giờ theo múi của máy chủ (Hostinger là UTC), nên đơn
   bán lúc 6h sáng giờ VN sẽ bị tính sang hôm trước. */
function gTheoNgay(array $rows, string $cotTien, array &$ngay, string $khoa): void {
  foreach ($rows as $r) {
    $d = date('Y-m-d', (int)$r['created_at']);
    if (!isset($ngay[$d])) $ngay[$d] = ['date' => $d, 'member' => 0, 'sale' => 0, 'expense' => 0,
                                        'cash' => 0, 'transfer' => 0, 'debt' => 0, 'debtpay' => 0];
    $tien = (int)$r[$cotTien];
    $ngay[$d][$khoa] += $tien;
    if ($khoa === 'expense') $ngay[$d]['cash'] -= $tien;
    /* Bán ghi nợ là doanh thu nhưng chưa có tiền; tiền về khi khách trả. */
    elseif (($r['method'] ?? '') === 'debt') $ngay[$d]['debt'] += $tien;
    else $ngay[$d][$r['method'] === 'transfer' ? 'transfer' : 'cash'] += $tien;
  }
}

/* Xoá hẳn một món / một gói. Hoá đơn, biên bản giao ca và lịch sử gói của
   khách đều đã CHÉP tên + giá vào dòng của mình, nên vẫn đọc lại được. Chỉ
   cắt dây nối (product_id / package_id = NULL): SQLite có thể cấp lại đúng
   số id đó cho món thêm sau — để nguyên dây thì xoá một hoá đơn cũ sẽ cộng
   kho nhầm sang món mới. */
function gXoaMon(int $id): void {
  $pdo = db();
  $pdo->prepare('UPDATE sale_items SET product_id = NULL WHERE product_id = ?')->execute([$id]);
  $pdo->prepare('UPDATE shift_check_items SET product_id = NULL WHERE product_id = ?')->execute([$id]);
  $pdo->prepare('DELETE FROM stock_moves WHERE product_id = ?')->execute([$id]);
  $pdo->prepare('DELETE FROM products WHERE id = ?')->execute([$id]);
}
function gXoaGoi(int $id): void {
  db()->prepare('UPDATE memberships SET package_id = NULL WHERE package_id = ?')->execute([$id]);
  db()->prepare('DELETE FROM packages WHERE id = ?')->execute([$id]);
}

/* ---------------- mục lớn (hàng hoá, gói tập) ---------------- */

/* Các mục của một loại, theo thứ tự đã kéo. Món nào mang tên mục chưa có
   trong bảng (món cũ, hoặc vừa gõ tên mục mới ở màn sửa món) thì tự dựng
   mục đó ở cuối — không để món nào "mồ côi" không hiện ra. */
function gNhom(string $kind): array {
  $pdo = db();
  $q   = $pdo->quote($kind);
  if ($kind === 'goi') {
    /* Gói tập chưa có mục (gói thêm từ trước khi có mục) vào mục đầu tiên. */
    $dau = $pdo->query("SELECT name FROM catalog_groups WHERE kind = 'goi' ORDER BY sort, id LIMIT 1")->fetchColumn();
    if ($dau === false) {
      $pdo->exec("INSERT INTO catalog_groups (kind, name, sort) VALUES ('goi', 'Khách thường', 1)");
      $dau = 'Khách thường';
    }
    if ($pdo->query("SELECT 1 FROM packages WHERE kind = 'goi' AND grp = '' LIMIT 1")->fetchColumn())
      $pdo->prepare("UPDATE packages SET grp = ? WHERE kind = 'goi' AND grp = ''")->execute([$dau]);
  }
  $dung = $kind === 'sp' ? 'SELECT DISTINCT category n FROM products'
                         : "SELECT DISTINCT grp n FROM packages WHERE kind = 'goi'";
  $co = [];
  foreach ($pdo->query("SELECT name FROM catalog_groups WHERE kind = $q")->fetchAll() as $r) $co[$r['name']] = 1;
  $max = (int)$pdo->query("SELECT COALESCE(MAX(sort),0) FROM catalog_groups WHERE kind = $q")->fetchColumn();
  $ins = $pdo->prepare('INSERT OR IGNORE INTO catalog_groups (kind, name, sort) VALUES (?,?,?)');
  foreach ($pdo->query($dung)->fetchAll() as $r)
    if ($r['n'] !== '' && !isset($co[$r['n']])) { $ins->execute([$kind, $r['n'], ++$max]); $co[$r['n']] = 1; }

  $rows = $pdo->query("SELECT id, name, sort FROM catalog_groups WHERE kind = $q ORDER BY sort, id")->fetchAll();
  return array_map(function ($r) { return ['id' => (int)$r['id'], 'name' => $r['name'], 'sort' => (int)$r['sort']]; }, $rows);
}

/* Xếp món theo thứ tự mục, rồi theo thứ tự trong mục. */
function gXepTheoNhom(array $rows, array $nhom, string $cot): array {
  $vt = [];
  foreach ($nhom as $i => $g) $vt[$g['name']] = $i;
  usort($rows, function ($a, $b) use ($vt, $cot) {
    return [$vt[$a[$cot]] ?? 999, (int)$a['sort'], $a['name']] <=> [$vt[$b[$cot]] ?? 999, (int)$b['sort'], $b['name']];
  });
  return array_values($rows);
}

/* Có ai đang giữ ca (đã nhận ca, chưa chốt) không. Chưa thì máy quầy chưa
   được thu tiền: không biết khoản đó của ca nào, ai bán, và két chưa ai đếm.
   Chủ / quản lý thì không chặn — họ tự chịu trách nhiệm khoản mình thu. */
function gPhaiNhanCa(array $u): void {
  if (gLaQuanLy($u)) return;
  $co = db()->query("SELECT 1 FROM shift_checks WHERE kind = 'open' AND close_id IS NULL LIMIT 1")->fetchColumn();
  if (!$co) out(['ok' => false, 'code' => 'need_shift',
                 'error' => 'Chưa ai nhận ca — bấm "Nhận ca" ở Quầy trước rồi mới bán / đăng ký.'], 409);
}

/* ---------------- giờ ca ---------------- */

function gPhut(string $hhmm): int {
  $p = explode(':', $hhmm);
  return (int)$p[0] * 60 + (int)($p[1] ?? 0);
}

/* Các ca, kèm "bây giờ nhận được ca này không".

   Nhận ca được từ 60 phút trước giờ vào ca tới lúc hết ca: ca sáng 5:00–11:30
   thì nhận từ 4:00 tới 11:30. Qua 11:30 là hết nhận ca sáng — tới chiều
   mà còn bấm nhận ca sáng thì biên bản ghi sai ca, chủ xem lại không ra. */
function gCaList(?int $now = null): array {
  $now = $now ?? time();
  $thu = gCheDoThu();
  $p   = (int)date('G', $now) * 60 + (int)date('i', $now);
  $rows = db()->query('SELECT id, name, start_time, end_time FROM shifts WHERE active = 1 ORDER BY sort')->fetchAll();
  foreach ($rows as &$r) {
    $r['id'] = (int)$r['id'];
    $tu  = gPhut((string)$r['start_time']) - 60;
    $den = gPhut((string)$r['end_time']);
    /* Ca qua đêm (22:00–06:00) thì khoảng nhận ca vắt qua 0 giờ. */
    $r['can_open'] = $thu || ($den > $tu ? ($p >= $tu && $p < $den) : ($p >= ($tu + 1440) % 1440 || $p < $den));
  }
  unset($r);
  return $rows;
}

/* Chế độ thử: tới lúc nào thì hết (0 = đang tắt). Bật 2 tiếng rồi tự tắt —
   quên tắt cũng không thành lỗ hổng lâu dài trên máy thật. */
function gCheDoThu(): int {
  $t = (int)shSetting('gym_test_until', '0');
  return $t > time() ? $t : 0;
}

/* Ai đang trong ca (đã chấm công vào, chưa ra) — để máy quầy hỏi "ai nhận ca". */
function gDangLam(): array {
  return array_map(function ($r) {
    return ['id' => (int)$r['id'], 'name' => $r['name'], 'since' => (int)$r['clock_in_at']];
  }, db()->query("SELECT e.id, e.name, a.clock_in_at FROM attendance a JOIN employees e ON e.id = a.employee_id
                   WHERE a.clock_out_at IS NULL ORDER BY a.clock_in_at")->fetchAll());
}

function gGioCa(array $ds): string {
  return implode(', ', array_map(function ($c) {
    return 'ca ' . $c['name'] . ' ' . substr((string)$c['start_time'], 0, 5) . '–' . substr((string)$c['end_time'], 0, 5);
  }, $ds));
}

/* ---------------- chi tiết một ca (lịch sử theo ngày) ---------------- */

/* Trong một lần chốt (hoặc két đang mở khi $closeId = null) có gì: ai đăng
   ký gói nào, bán được bao nhiêu chai mỗi loại, chi gì. */
function gChiTiet(?int $closeId): array {
  $dk  = $closeId === null ? 'close_id IS NULL' : 'close_id = ' . (int)$closeId;
  $pdo = db();
  $goi = array_map(function ($r) {
    return ['member_id' => (int)$r['member_id'], 'member' => $r['member'], 'package_name' => $r['package_name'],
            'kind' => $r['kind'], 'days' => (int)$r['days'], 'price' => (int)$r['price'], 'method' => $r['method'],
            'at' => (int)$r['created_at'], 'who' => $r['who']];
  }, $pdo->query("SELECT m.member_id, mb.name member, m.package_name, m.kind, m.days, m.price, m.method, m.created_at, e.name who
                    FROM memberships m JOIN members mb ON mb.id = m.member_id
                    LEFT JOIN employees e ON e.id = m.employee_id
                   WHERE m.$dk ORDER BY m.created_at")->fetchAll());
  $hang = array_map(function ($r) {
    return ['name' => $r['name'], 'qty' => (int)$r['qty'], 'total' => (int)$r['total'], 'transfer' => (int)$r['transfer'],
            'debt' => (int)$r['debt']];
  }, $pdo->query("SELECT i.name, SUM(i.qty) qty, SUM(i.qty * i.price) total,
                         SUM(CASE WHEN s.method = 'transfer' THEN i.qty * i.price ELSE 0 END) transfer,
                         SUM(CASE WHEN s.method = 'debt' THEN i.qty * i.price ELSE 0 END) debt
                    FROM sale_items i JOIN sales s ON s.id = i.sale_id
                   WHERE s.method <> 'free' AND s.$dk GROUP BY i.name ORDER BY total DESC, i.name")->fetchAll());
  $khongThu = array_map(function ($r) {
    return ['to' => $r['free_to'], 'what' => (string)$r['what'], 'value' => (int)$r['value'], 'at' => (int)$r['created_at'], 'who' => $r['who']];
  }, $pdo->query("SELECT s.free_to, s.created_at, e.name who, (SELECT SUM(qty * price) FROM sale_items WHERE sale_id = s.id) value,
                         (SELECT GROUP_CONCAT(name || ' ×' || qty, ', ') FROM sale_items WHERE sale_id = s.id) what
                    FROM sales s LEFT JOIN employees e ON e.id = s.employee_id
                   WHERE s.method = 'free' AND s.$dk ORDER BY s.created_at")->fetchAll());
  $soThuChi = $pdo->query("SELECT x.amount, x.reason, x.kind, x.created_at, e.name who FROM expenses x
                   LEFT JOIN employees e ON e.id = x.employee_id WHERE x.$dk ORDER BY x.created_at")->fetchAll();
  $theoLoai = function (string $loai) use ($soThuChi) {
    return array_values(array_map(function ($r) {
      return ['amount' => (int)$r['amount'], 'reason' => $r['reason'], 'at' => (int)$r['created_at'], 'who' => $r['who']];
    }, array_filter($soThuChi, function ($r) use ($loai) { return $r['kind'] === $loai; })));
  };
  $chi = $theoLoai('chi');
  $no = array_map(function ($r) {
    return ['member_id' => (int)$r['member_id'], 'member' => $r['member'], 'amount' => (int)$r['amount'],
            'method' => $r['method'], 'at' => (int)$r['created_at'], 'who' => $r['who']];
  }, $pdo->query("SELECT p.member_id, mb.name member, p.amount, p.method, p.created_at, e.name who
                    FROM debt_payments p JOIN members mb ON mb.id = p.member_id
                    LEFT JOIN employees e ON e.id = p.employee_id WHERE p.$dk ORDER BY p.created_at")->fetchAll());
  $ghiNo = array_map(function ($r) {
    return ['member_id' => (int)$r['member_id'], 'member' => $r['member'], 'amount' => (int)$r['total'],
            'what' => (string)$r['what'], 'at' => (int)$r['created_at'], 'who' => $r['who']];
  }, $pdo->query("SELECT s.member_id, mb.name member, s.total, s.created_at, e.name who,
                         (SELECT GROUP_CONCAT(name || ' ×' || qty, ', ') FROM sale_items WHERE sale_id = s.id) what
                    FROM sales s JOIN members mb ON mb.id = s.member_id
                    LEFT JOIN employees e ON e.id = s.employee_id
                   WHERE s.method = 'debt' AND s.$dk ORDER BY s.created_at")->fetchAll());
  return ['memberships' => $goi, 'products' => $hang, 'expenses' => $chi, 'incomes' => $theoLoai('thu'),
          'adjusts' => $theoLoai('dc'), 'debt_pays' => $no, 'debt_sales' => $ghiNo, 'free_sales' => $khongThu,
          'voids' => gNhamDs("v.status <> 'undo' AND v." . $dk),
          'sales_n' => (int)$pdo->query("SELECT COUNT(*) FROM sales WHERE method <> 'free' AND $dk")->fetchColumn()];
}

/* ---------------- các lệnh ---------------- */

/* Tài khoản NHÂN VIÊN chỉ để chấm công, đăng ký / xem lịch trực, xem công.
   Hội viên, quầy, két, chốt ca làm trên máy tính ở quầy (tài khoản "Máy
   quầy") hoặc tài khoản chủ / quản lý — nhân viên ở nhà mở điện thoại lên
   không xem được danh sách khách, số điện thoại khách, tiền trong két.
   Chặn ở đây cho chắc, không chỉ ẩn nút trên giao diện. Riêng gym_flow là
   để điện thoại biết đang ở bước nào của ca. */
if ($action !== 'gym_flow') {
  $ai = shRequireUser();
  if ($ai['role'] === 'staff')
    out(['ok' => false, 'code' => 'staff_only',
         'error' => 'Tài khoản nhân viên chỉ dùng để chấm công và xem lịch. Hội viên, bán hàng, nhận / chốt ca làm trên máy tính ở quầy.'], 403);
}

switch ($action) {

/* ===== gói tập ===== */

case 'packages': {
  $u = shRequireUser();
  $tatCa = gLaQuanLy($u) && inp('all');
  gDanhDauKhachMoi();
  gDanhDauTapThu();
  $nhom = gNhom('goi');
  $rows = db()->query('SELECT * FROM packages ' . ($tatCa ? '' : 'WHERE active = 1 ')
                     . 'ORDER BY sort, id')->fetchAll();
  foreach ($rows as &$r) {
    foreach (['id', 'days', 'price', 'sort', 'active', 'new_only', 'trial'] as $k) $r[$k] = (int)$r[$k];
    if (!in_array($r['kind'], ['goi', 'baoluu', 'congngay'], true)) $r['kind'] = 'goi';
    $r['hssv'] = $r['kind'] === 'goi' && gLaGoiHssv($r);
  }
  unset($r);
  /* Gói tập theo thứ tự mục, dịch vụ để sau cùng theo thứ tự riêng. */
  $goi = gXepTheoNhom(array_filter($rows, function ($r) { return $r['kind'] === 'goi'; }), $nhom, 'grp');
  $dv  = array_values(array_filter($rows, function ($r) { return $r['kind'] !== 'goi'; }));
  out(['ok' => true, 'rows' => array_merge($goi, $dv), 'groups' => $nhom, 'can_edit' => gLaQuanLy($u)]);
}

case 'package_save': {
  $u    = shRequireManager();
  $id   = (int)inp('id', 0);
  $name = trim((string)inp('name', ''));
  [$days, $chu] = gDocSoNgay(inp('days', 0));
  $price= max(0, (int)inp('price', 0));
  $kind = in_array(inp('kind'), ['baoluu', 'congngay'], true) ? (string)inp('kind') : 'goi';
  if ($name === '') out(['ok' => false, 'error' => 'Chưa đặt tên.'], 400);
  /* Dịch vụ được để 0 ngày (cộng dồn: số ngày mỗi lần mỗi khác, lễ tân gõ
     lúc bán). Gói tập thì không. */
  if ($days < ($kind === 'goi' ? 1 : 0) || $days > 3660)
    out(['ok' => false, 'error' => 'Số ngày phải từ ' . ($kind === 'goi' ? 1 : 0) . ' tới 3660.'], 400);
  if ($id > 0) {
    db()->prepare('UPDATE packages SET name = ?, days = ?, days_text = ?, price = ?, active = ? WHERE id = ?')
        ->execute([$name, $days, $chu, $price, (int)(bool)inp('active', 1), $id]);
    if (inp('new_only') !== null)
      db()->prepare("UPDATE packages SET new_only = ? WHERE id = ? AND kind = 'goi'")->execute([inp('new_only') ? 1 : 0, $id]);
    if (inp('trial') !== null)
      db()->prepare("UPDATE packages SET trial = ? WHERE id = ? AND kind = 'goi'")->execute([inp('trial') ? 1 : 0, $id]);
  } else {
    /* Gói mới vào đúng mục vừa bấm "+", đứng cuối mục đó. */
    $grp  = $kind === 'goi' ? trim((string)inp('grp', '')) : '';
    $sort = (int)db()->query('SELECT COALESCE(MAX(sort),0) + 1 FROM packages')->fetchColumn();
    db()->prepare('INSERT INTO packages (name, kind, days, days_text, price, sort, grp) VALUES (?,?,?,?,?,?,?)')
        ->execute([$name, $kind, $days, $chu, $price, $sort, $grp]);
    $id = (int)db()->lastInsertId();
    gNhom('goi');
  }
  shAudit((int)$u['id'], 'package_save', "#$id $name $days ngày $price");
  out(['ok' => true, 'id' => $id, 'days' => $days, 'days_text' => $chu]);
}

/* ===== hội viên ===== */

case 'member_search': {
  shRequireUser();
  $q      = trim((string)inp('q', ''));
  $loc    = (string)inp('filter', 'all');
  $nay    = shToday();
  $sapHet = shAddDays($nay, 5);
  $dk = []; $ts = [];

  if ($q !== '') {
    $so = preg_replace('/\D/', '', $q);
    if ($so !== '' && strlen($so) === strlen(preg_replace('/\s/', '', $q))) {
      /* Gõ toàn số: số điện thoại (khớp một đoạn) hoặc mã vân tay (khớp hẳn). */
      $dk[] = '(phone LIKE ? OR fp_code = ?)';
      $ts[] = '%' . $so . '%'; $ts[] = $so;
    } else {
      /* Từng chữ phải có mặt, không cần đúng thứ tự: "lan nguyen" vẫn ra
         "Nguyễn Thị Lan". */
      foreach (explode(' ', gKhongDau($q)) as $tu) {
        if ($tu === '') continue;
        $dk[] = "name_kd LIKE ? ESCAPE '\\'";
        $ts[] = '%' . addcslashes($tu, '%_\\') . '%';
      }
    }
  }

  /* Đăng ký gần đây: các lượt mua gói tập 7 ngày qua (hôm nay + 6 ngày
     trước), mới nhất trên đầu — một khách mua 2 lần thì hiện 2 dòng. Bỏ
     dòng nhập từ piGym. Đang gõ tìm thì như các tab khác: bỏ bộ lọc. */
  $tuGanDay = strtotime(shAddDays($nay, -6) . ' 00:00:00');
  $dkGan = "x.kind = 'goi' AND x.method IN ('cash','transfer') AND x.created_at >= ?";

  /* Còn nợ = bán ghi nợ − đã trả (như gNo), tính ngay trong câu hỏi. */
  $noSql = "(COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.member_id = members.id AND s.method = 'debt'), 0)
           - COALESCE((SELECT SUM(p.amount) FROM debt_payments p WHERE p.member_id = members.id), 0))";
  $locSql = [
    'luuy' => ["(kind = 'kho' OR no_fp = 1)", []],
    'no'   => ["$noSql > 0", []],
    'sap'  => ["end_date > ? AND end_date <= ?", [$nay, $sapHet]],
    'con'  => ["end_date > ?", [$nay]],
    'het'  => ["end_date <> '' AND end_date <= ?", [$nay]],
    'chua' => ["end_date = ''", []],
  ];
  /* Đang tìm theo tên thì bỏ bộ lọc: khách đứng trước quầy, cần ra NGƯỜI
     đó, chứ không phải "người đó nếu họ còn hạn". */
  /* Riêng tab "Khách lưu ý" thì vẫn giữ: tìm trong đúng nhóm đó. */
  if (($q === '' || $loc === 'luuy' || $loc === 'no') && isset($locSql[$loc])) { $dk[] = $locSql[$loc][0]; $ts = array_merge($ts, $locSql[$loc][1]); }

  $thuTu = ['sap' => 'end_date ASC', 'het' => 'end_date DESC', 'no' => "$noSql DESC"];
  /* Khách còn hạn lên đầu (theo tên), rồi khách hết hạn — ai mới hết lên
     trước — cuối cùng là khách chưa đăng ký gói. Gõ tên phổ biến ("Huy")
     ra cả trăm người thì người đang tập luôn nằm ở trên. */
  $uuTien = "(end_date > ?) DESC, CASE WHEN end_date > ? THEN '' ELSE end_date END DESC, ";
  $theoLoc = ($q === '' || $loc === 'no') && isset($thuTu[$loc]);
  $sql = 'SELECT * FROM members' . ($dk ? ' WHERE ' . implode(' AND ', $dk) : '')
       . ' ORDER BY ' . ($theoLoc ? $thuTu[$loc] . ', ' : $uuTien) . 'name_kd LIMIT ' . ($loc === 'no' ? 500 : 80);
  if (!$theoLoc) { $ts[] = $nay; $ts[] = $nay; }
  if ($loc === 'moi' && $q === '') {
    $st = db()->prepare("SELECT m.*, x.package_name dk_goi, x.price dk_gia, x.method dk_pt, x.created_at dk_at, e.name dk_who,
                                (SELECT COUNT(*) FROM memberships y WHERE y.member_id = m.id AND y.kind = 'goi' AND y.id <> x.id
                                   AND (y.start_date < x.start_date OR (y.start_date = x.start_date AND y.id < x.id))
                                   AND NOT EXISTS (SELECT 1 FROM packages p WHERE p.trial = 1 AND p.kind = 'goi'
                                                     AND (p.id = y.package_id OR p.name = y.package_name))) dk_truoc
                           FROM memberships x JOIN members m ON m.id = x.member_id
                           LEFT JOIN employees e ON e.id = x.employee_id
                          WHERE $dkGan ORDER BY x.created_at DESC, x.id DESC LIMIT 80");
    $st->execute([$tuGanDay]);
    $rows = array_map(function ($r) {
      return gMemberRow($r) + ['dk' => ['goi' => $r['dk_goi'], 'gia' => (int)$r['dk_gia'], 'pt' => $r['dk_pt'],
                                        'at' => (int)$r['dk_at'], 'who' => (string)$r['dk_who'], 'moi' => (int)$r['dk_truoc'] === 0]];
    }, $st->fetchAll());
  } else {
    $st = db()->prepare($sql);
    $st->execute($ts);
    $rows = array_map('gMemberRow', $st->fetchAll());
  }

  $st = db()->prepare("SELECT COUNT(*) tat_ca,
            SUM(CASE WHEN end_date > ? AND end_date <= ? THEN 1 ELSE 0 END) sap,
            SUM(CASE WHEN end_date > ? THEN 1 ELSE 0 END) con,
            SUM(CASE WHEN end_date <> '' AND end_date <= ? THEN 1 ELSE 0 END) het,
            SUM(CASE WHEN end_date = '' THEN 1 ELSE 0 END) chua,
            SUM(CASE WHEN kind = 'kho' OR no_fp = 1 THEN 1 ELSE 0 END) luuy
          FROM members");
  $st->execute([$nay, $sapHet, $nay, $nay]);
  $dem = array_map('intval', $st->fetch());
  /* Khách đang nợ: bao nhiêu người, tổng bao nhiêu tiền. */
  $no = db()->query("SELECT COUNT(*), COALESCE(SUM(n), 0) FROM (SELECT $noSql n FROM members) WHERE n > 0")->fetch(PDO::FETCH_NUM);
  $st = db()->prepare("SELECT COUNT(*) FROM memberships x WHERE $dkGan");
  $st->execute([$tuGanDay]);
  $dem['moi'] = (int)$st->fetchColumn();
  $dem['no'] = (int)$no[0];
  $dem['no_sum'] = (int)$no[1];

  out(['ok' => true, 'rows' => $rows, 'counts' => $dem, 'today' => $nay, 'dkGan' => $loc === 'moi' && $q === '']);
}

case 'member_get': {
  $u  = shRequireUser();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT * FROM members WHERE id = ?');
  $st->execute([$id]);
  $m = $st->fetch();
  if (!$m) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);

  $st = db()->prepare('SELECT m.*, e.name who FROM memberships m
                         LEFT JOIN employees e ON e.id = m.employee_id
                        WHERE m.member_id = ? ORDER BY m.end_date DESC, m.id DESC');
  $st->execute([$id]);
  $ds = [];
  foreach ($st->fetchAll() as $r) {
    $ds[] = [
      'id' => (int)$r['id'], 'package_id' => (int)$r['package_id'], 'package_name' => $r['package_name'], 'days' => (int)$r['days'],
      'kind' => $r['kind'], 'hold_from' => $r['hold_from'], 'hold_to' => $r['hold_to'],
      /* Đang nghỉ bảo lưu và đây là dòng cuối hạn — mới rút ngắn được. */
      'can_end_hold' => $r['kind'] === 'baoluu' && $r['hold_from'] <= shToday() && shToday() < $r['hold_to']
                        && $r['end_date'] === $m['end_date'],
      'start_date' => $r['start_date'], 'end_date' => $r['end_date'], 'price' => (int)$r['price'],
      'method' => $r['method'], 'who' => $r['who'], 'note' => $r['note'],
      'at' => (int)$r['created_at'], 'closed' => $r['close_id'] !== null,
      'can_del' => gLaQuanLy($u),
    ];
  }
  /* Công nợ: các đơn ghi nợ và các lần trả, mới nhất trước. */
  $st = db()->prepare("SELECT 'sale' t, s.id, s.total amount, s.created_at at, e.name who,
                              (SELECT GROUP_CONCAT(name || ' ×' || qty, ', ') FROM sale_items WHERE sale_id = s.id) what, s.close_id, s.employee_id
                         FROM sales s LEFT JOIN employees e ON e.id = s.employee_id
                        WHERE s.member_id = ? AND s.method = 'debt'
                       UNION ALL
                       SELECT 'pay', p.id, p.amount, p.created_at, e.name, p.method, p.close_id, p.employee_id
                         FROM debt_payments p LEFT JOIN employees e ON e.id = p.employee_id
                        WHERE p.member_id = ?
                       ORDER BY at DESC LIMIT 40");
  $st->execute([$id, $id]);
  $no = array_map(function ($r) use ($u) {
    return ['type' => $r['t'], 'id' => (int)$r['id'], 'amount' => (int)$r['amount'], 'at' => (int)$r['at'],
            'who' => $r['who'], 'what' => (string)$r['what'],
            'can_del' => gLaQuanLy($u)];
  }, $st->fetchAll());
  $the = [];
  if (gLaQuanLy($u)) {
    $st = db()->prepare('SELECT c.id, c.status, c.valid_until, c.note, c.created_at, e.name who, r.name reviewer
                           FROM member_cards c LEFT JOIN employees e ON e.id = c.employee_id
                           LEFT JOIN employees r ON r.id = c.reviewed_by
                          WHERE c.member_id = ? ORDER BY c.id DESC');
    $st->execute([$id]);
    $the = array_map(function ($r) { $r['id'] = (int)$r['id']; $r['created_at'] = (int)$r['created_at']; return $r; }, $st->fetchAll());
  }
  $st = db()->prepare('SELECT photo, source, created_at FROM member_photos WHERE member_id = ?');
  $st->execute([$id]);
  $anh = $st->fetch() ?: null;
  $st = db()->prepare('SELECT MAX(at), SUM(at > ?) FROM checkins WHERE member_id = ?');
  $st->execute([time() - 30 * 86400, $id]);
  [$cuoi, $n30] = $st->fetch(PDO::FETCH_NUM);
  $luot = ['last' => (int)$cuoi, 'n30' => (int)$n30];
  out(['ok' => true, 'member' => gMemberRow($m), 'history' => $ds, 'luot_that' => gSoLuotThat($id), 'debt_rows' => $no, 'cards' => $the,
       'photo' => $anh ? $anh['photo'] : '', 'photo_src' => $anh ? $anh['source'] : '',
       'photo_at' => $anh ? (int)$anh['created_at'] : 0, 'fps' => gVanTay($id), 'visits' => $luot,
       'fp_retake_left' => gLaQuanLy($u) ? null : gLuotLayLaiCon(),
       'photo_old' => (function () use ($id) { $st = db()->prepare('SELECT COUNT(*) FROM member_photos_old WHERE member_id = ?');
                                              $st->execute([$id]); return (int)$st->fetchColumn(); })(),
       'created_at' => (int)$m['created_at'], 'today' => shToday(), 'can_manage' => gLaQuanLy($u)]);
}

/* Thêm mới hoặc sửa. Khi sửa thì chỉ đụng tới trường nào được gửi lên —
   bấm "Khó" ở màn hồ sơ chỉ gửi mỗi kind, không được xoá mất ghi chú. */
case 'member_save': {
  $u  = shRequireUser();
  $id = (int)inp('id', 0);
  if ($id === 0) gMoLuot();
  $co = function (string $k) { global $req; return array_key_exists($k, $req); };

  $f = [];
  if ($co('name'))    $f['name']    = trim((string)inp('name'));
  if ($co('phone'))   $f['phone']   = shPhone((string)inp('phone'));
  /* Máy quầy chỉ thấy số đã che. Gửi lại số che (còn dấu •) hay để trống
     khi sửa thì giữ nguyên số cũ — lọc dấu • đi thì "09••••5678" thành
     "095678", ghi đè mất số thật. Gõ hẳn số mới thì vẫn đổi được. */
  if ($co('phone') && !gXemDuSo() && $id > 0
      && (preg_match('/[^\d\s+().-]/u', (string)inp('phone')) || $f['phone'] === '')) unset($f['phone']);
  if ($co('fp_code')) $f['fp_code'] = trim((string)inp('fp_code'));
  if ($co('note'))    $f['note']    = trim((string)inp('note'));
  if ($co('kind'))    $f['kind']    = in_array(inp('kind'), ['de', 'kho'], true) ? (string)inp('kind') : '';
  if ($co('no_fp'))   $f['no_fp']   = inp('no_fp') ? 1 : 0;
  /* Cho ghi nợ và hạn mức: chỉ chủ / quản lý. */
  if (gLaQuanLy($u)) {
    if ($co('debt_ok'))    $f['debt_ok']    = inp('debt_ok') ? 1 : 0;
    if ($co('debt_limit')) $f['debt_limit'] = max(0, (int)inp('debt_limit'));
  }
  if (isset($f['name'])) {
    if ($f['name'] === '') out(['ok' => false, 'error' => 'Chưa nhập tên.'], 400);
    $f['name_kd'] = gKhongDau($f['name']);
  }
  if ($id === 0 && !isset($f['name'])) out(['ok' => false, 'error' => 'Chưa nhập tên.'], 400);

  /* Máy quầy không đổi được tên / số điện thoại / mã vân tay của hồ sơ đã
     có: đổi tên là "chuyển" gói của khách này sang người khác, đổi số là
     biến khách cũ thành khách mới để bán giá khuyến mãi. Ô nào đang trống
     thì vẫn điền vào được. Sửa nhầm thì nhờ quản lý. */
  if ($id > 0 && !gLaQuanLy($u)) {
    $st = db()->prepare('SELECT name, phone, fp_code FROM members WHERE id = ?');
    $st->execute([$id]);
    $cu = $st->fetch();
    if (!$cu) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);
    if (isset($f['name']) && $f['name'] !== trim($cu['name']))
      out(['ok' => false, 'code' => 'locked', 'error' => 'Đổi họ tên khách cần quản lý — máy quầy không sửa được.'], 403);
    if (isset($f['phone']) && $f['phone'] !== $cu['phone'] && $cu['phone'] !== '')
      out(['ok' => false, 'code' => 'locked', 'error' => 'Đổi số điện thoại khách cần quản lý — máy quầy chỉ thêm được số khi hồ sơ chưa có số.'], 403);
    if (isset($f['fp_code']) && $f['fp_code'] !== $cu['fp_code'] && $cu['fp_code'] !== '')
      out(['ok' => false, 'code' => 'locked', 'error' => 'Đổi mã vân tay cần quản lý.'], 403);
  }

  /* Lễ tân không nhớ khách đã có hồ sơ chưa thì tạo mới cho chắc — rồi một
     người có hai hồ sơ, gia hạn vào hồ sơ này mà tra ra hồ sơ kia là "hết
     hạn". Chặn ngay lúc tạo, cho bấm "vẫn lưu" nếu đúng là hai người. */
  if (!empty($f['phone']) && !inp('force')) {
    $st = db()->prepare('SELECT id, name FROM members WHERE phone = ? AND id <> ?');
    $st->execute([$f['phone'], $id]);
    if ($dup = $st->fetch())
      out(['ok' => false, 'code' => 'dup', 'dup' => ['id' => (int)$dup['id'], 'name' => $dup['name']],
           'error' => 'Số ' . (gXemDuSo() ? $f['phone'] : gAnSo($f['phone'])) . ' đã có hồ sơ: ' . $dup['name'] . '.'], 409);
  }

  if ($id > 0) {
    if ($f) {
      $set = implode(', ', array_map(function ($k) { return "$k = ?"; }, array_keys($f)));
      db()->prepare("UPDATE members SET $set WHERE id = ?")->execute(array_merge(array_values($f), [$id]));
    }
  } else {
    $f += ['phone' => '', 'fp_code' => '', 'note' => '', 'kind' => '', 'no_fp' => 0];
    db()->prepare('INSERT INTO members (name, name_kd, phone, fp_code, kind, no_fp, note, created_by, created_at)
                   VALUES (?,?,?,?,?,?,?,?,?)')
        ->execute([$f['name'], $f['name_kd'], $f['phone'], $f['fp_code'], $f['kind'], $f['no_fp'], $f['note'],
                   (int)$u['id'], time()]);
    $id = (int)db()->lastInsertId();
    shAudit((int)$u['id'], 'member_new', "#$id {$f['name']}");
    gXongLuot(['ok' => true, 'id' => $id]);
  }
  out(['ok' => true, 'id' => $id]);
}

case 'member_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  db()->beginTransaction();      // quầy đang bán gói cho đúng khách này thì đợi, đừng xoá luôn gói vừa thu tiền
  $st = db()->prepare('SELECT COUNT(*) FROM memberships WHERE member_id = ? AND close_id IS NULL');
  $st->execute([$id]);
  if ((int)$st->fetchColumn() > 0)
    out(['ok' => false, 'error' => 'Người này có khoản đóng tiền chưa chốt ca. Xoá khoản đó trước, không thì két lệch.'], 409);
  if (gNo($id) !== 0)
    out(['ok' => false, 'error' => 'Người này còn công nợ ' . number_format(gNo($id), 0, ',', '.') . 'đ — thu hoặc xoá khoản nợ trước.'], 409);
  /* Đã từng ghi nợ / trả nợ (dù nay hết nợ): các lần trả là tiền thật đã vào
     két của những ca đã chốt. Xoá hồ sơ thì sổ két mất dòng — trước đây chỗ
     này văng "Máy chủ gặp lỗi" vì ràng buộc dữ liệu; giờ nói rõ lý do. */
  $st = db()->prepare("SELECT (SELECT COUNT(*) FROM debt_payments WHERE member_id = ?)
                            + (SELECT COUNT(*) FROM sales WHERE member_id = ? AND method = 'debt')");
  $st->execute([$id, $id]);
  if ((int)$st->fetchColumn() > 0)
    out(['ok' => false, 'error' => 'Người này có lịch sử ghi nợ / trả nợ nên không xoá được (để giữ đúng sổ két các ca cũ). Không dùng nữa thì tắt "Cho ghi nợ" trong hồ sơ.'], 409);
  $st = db()->prepare("SELECT COUNT(*) FROM void_requests WHERE member_id = ? AND status = 'pending'");
  $st->execute([$id]);
  if ((int)$st->fetchColumn() > 0)
    out(['ok' => false, 'error' => 'Người này có khoản quầy báo nhầm đang chờ xem — vào Hôm nay xử lý khoản đó trước.'], 409);
  /* Gói đã thu tiền ở ca đã chốt: xoá hồ sơ là doanh thu ngày đó hụt đi mà
     không ai hay (biên bản chốt vẫn giữ số cũ). Phải xoá gói trước — lúc đó
     người xoá nhìn thấy rõ mình bỏ khoản tiền nào. */
  $st = db()->prepare("SELECT COUNT(*) n, COALESCE(SUM(price), 0) t FROM memberships
                        WHERE member_id = ? AND close_id > 0 AND price > 0 AND method IN ('cash', 'transfer')");
  $st->execute([$id]);
  $co = $st->fetch();
  if ((int)$co['n'] > 0)
    out(['ok' => false, 'error' => 'Người này có ' . (int)$co['n'] . ' gói đã thu tiền (' . number_format((int)$co['t'], 0, ',', '.')
         . 'đ) ở ca đã chốt — xoá hồ sơ là doanh thu mất theo. Đúng là đăng ký nhầm thì xoá gói trong Lịch sử gói trước, rồi xoá hồ sơ.'], 409);
  $st = db()->prepare('SELECT name FROM members WHERE id = ?');
  $st->execute([$id]);
  $ten = (string)$st->fetchColumn();
  if ($ten === '') out(['ok' => false, 'error' => 'Không còn hồ sơ này.'], 404);
  db()->prepare('DELETE FROM members WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'member_del', "#$id $ten");
  db()->commit();
  out(['ok' => true]);
}

/* Đăng ký hoặc gia hạn. Còn hạn thì gói mới nối tiếp ngay sau ngày hết
   hạn cũ — khách gia hạn sớm ba ngày không được mất ba ngày. Hết hạn rồi
   thì tính từ hôm nay. Lễ tân đổi được ngày bắt đầu (khách đóng hôm qua,
   hôm nay mới nhập), nhưng ngày hết hạn thì máy tính, không gõ tay. */
case 'membership_add': {
  $u   = shRequireUser();
  gMoLuot();
  gPhaiNhanCa($u);
  $mid = (int)inp('member_id', 0);
  $st  = db()->prepare('SELECT * FROM members WHERE id = ?');
  $st->execute([$mid]);
  $m = $st->fetch();
  if (!$m) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);

  $st = db()->prepare('SELECT * FROM packages WHERE id = ?');
  $st->execute([(int)inp('package_id', 0)]);
  $g = $st->fetch();
  if (!$g || $g['kind'] !== 'goi') out(['ok' => false, 'error' => 'Chưa chọn gói.'], 400);
  if (!(int)$g['active'] && !gLaQuanLy($u))
    out(['ok' => false, 'code' => 'gia_doi', 'error' => 'Gói "' . $g['name'] . '" đã ngừng bán — chọn gói khác.'], 409);
  if ((int)$g['new_only'] && !gLaQuanLy($u) && ($vi = gKhongPhaiKhachMoi($m)) !== '')
    out(['ok' => false, 'code' => 'not_new', 'error' => $vi], 409);

  /* Nhân viên bán đúng gói theo bảng giá: không tự đổi giá, không lùi ngày
     bắt đầu. Giảm giá, khuyến mãi, nhập bù gói khách đóng hôm trước — việc
     của quản lý. Chặn ở đây chứ không chỉ khoá ô trên màn hình. */
  $ql    = gLaQuanLy($u);
  $nay   = shToday();
  $start = $ql ? (string)inp('start_date', '') : '';
  /* Hết hạn mà đã tập quá hạn mấy lần: gói mới tính từ lần tập quá hạn
     ĐẦU TIÊN — những buổi đó khách đã tập, phải nằm trong gói. Nhưng lùi về
     đó mà gói thành ra hết hạn ngay hôm nay (vé 1 buổi, hay lần quá hạn đã
     lâu lắm rồi) thì tính từ hôm nay: không bán một gói đã hết hạn. */
  $od = gQuaHan($m);
  $lui = $od && $od['first'] !== '' && shAddDays($od['first'], (int)$g['days']) > $nay;
  if ($start === '') $start = ($m['end_date'] !== '' && $m['end_date'] > $nay) ? $m['end_date'] : ($lui ? $od['first'] : $nay);
  if (!gNgay($start)) out(['ok' => false, 'error' => 'Ngày bắt đầu không đúng.'], 400);

  /* Gói HSSV: thẻ đã duyệt (còn hiệu lực) hoặc đang chờ duyệt thì bán
     luôn. Chưa có thì phải kèm ảnh thẻ — quản lý duyệt sau. Chủ / quản lý
     tự bán thì coi như đã xem thẻ tận mắt, không bắt chụp. */
  /* Ảnh thẻ: chụp trong app (card_photo), hoặc lễ tân đã gửi vào nhóm
     Zalo của quán (card_zalo) — chủ xem ảnh ở Zalo rồi duyệt trong app. */
  $anhThe = '';
  $quaZalo = false;
  if (gLaGoiHssv($g)) {
    $tt = gTheHssv($m)['status'];
    $anhThe = (string)inp('card_photo', '');
    $quaZalo = $anhThe === '' && (bool)inp('card_zalo');
    if ($quaZalo) {
      /* không có ảnh trong app — ảnh nằm ở nhóm Zalo */
    } elseif ($anhThe !== '') {
      if (strlen($anhThe) > 2500000 || !preg_match('#^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$#', $anhThe))
        out(['ok' => false, 'error' => 'Ảnh thẻ không đọc được — chụp lại.'], 400);
    } elseif (!in_array($tt, ['ok', 'pending'], true) && !$ql) {
      out(['ok' => false, 'code' => 'need_card',
           'error' => $tt === 'rejected' ? 'Thẻ HSSV lần trước bị từ chối — chụp thẻ mới thì mới bán giá HSSV được.'
                    : ($tt === 'expired' ? 'Thẻ HSSV đã hết hiệu lực — chụp thẻ mới.' : 'Gói HSSV cần ảnh thẻ học sinh / sinh viên (chụp trong app hoặc gửi vào nhóm Zalo).')], 400);
    }
  }

  $price = $ql && inp('price') !== null && inp('price') !== '' ? (int)inp('price') : (int)$g['price'];
  if ($price < 0) out(['ok' => false, 'error' => 'Số tiền không được âm.'], 400);
  if (!$ql && inp('price') !== null && inp('price') !== '' && (int)inp('price') !== $price) gGiaDoi('Gói "' . $g['name'] . '"', $price);
  if ($price === 0 && (int)$g['price'] === 0 && !($ql && inp('free')))
    out(['ok' => false, 'error' => $ql ? 'Gói "' . $g['name'] . '" chưa có giá — gõ số tiền khách đóng.'
                                      : 'Gói "' . $g['name'] . '" chưa có giá — nhờ quản lý đặt giá.'], 400);

  $end = shAddDays($start, (int)$g['days']);
  db()->prepare('INSERT INTO memberships (member_id, package_id, package_name, days, start_date, end_date,
                   price, method, employee_id, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      ->execute([$mid, (int)$g['id'], $g['name'], (int)$g['days'], $start, $end, $price,
                 gPhuongThuc(inp('method')), (int)$u['id'], trim((string)inp('note', '')), time()]);
  if ($anhThe !== '' || $quaZalo) {
    db()->prepare('INSERT INTO member_cards (member_id, membership_id, photo, via, employee_id, created_at) VALUES (?,?,?,?,?,?)')
        ->execute([$mid, (int)db()->lastInsertId(), $anhThe, $quaZalo ? 'zalo' : 'app', (int)$u['id'], time()]);
    db()->prepare("UPDATE members SET student = 'pending', student_note = '' WHERE id = ?")->execute([$mid]);
  }
  gMemberRefresh($mid);
  shAudit((int)$u['id'], 'membership_add', "#$mid {$g['name']} {$start}→$end $price");
  gXongLuot(['ok' => true, 'start_date' => $start, 'end_date' => $end, 'price' => $price]);
}

/* Dịch vụ cộng thêm: bảo lưu, cộng dồn, tặng buổi.

   Cả ba đều NỐI THÊM ngày vào cuối hạn hiện tại, giống hệt gia hạn — nên
   "hạn xa nhất" vẫn là một phép lấy max, không cần tính lại cả chuỗi.

   Bảo lưu khác ở chỗ còn ghi khoảng khách NGHỈ (hold_from → hold_to): để
   lễ tân tra tên thấy "đang bảo lưu tới 15/01" chứ không phải "còn 40 ngày"
   rồi tưởng khách đang tập. Chỉ bảo lưu được khi gói còn hạn. */
case 'service_add': {
  $u   = shRequireUser();
  gMoLuot();
  gPhaiNhanCa($u);
  $mid = (int)inp('member_id', 0);
  $st  = db()->prepare('SELECT * FROM members WHERE id = ?');
  $st->execute([$mid]);
  $m = $st->fetch();
  if (!$m) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);
  $st = db()->prepare('SELECT * FROM packages WHERE id = ?');
  $st->execute([(int)inp('package_id', 0)]);
  $g = $st->fetch();
  if (!$g || $g['kind'] === 'goi') out(['ok' => false, 'error' => 'Chưa chọn dịch vụ.'], 400);
  if (!(int)$g['active'] && !gLaQuanLy($u))
    out(['ok' => false, 'code' => 'gia_doi', 'error' => 'Dịch vụ "' . $g['name'] . '" đã ngừng — chọn mục khác.'], 409);

  $days = inp('days') !== null && inp('days') !== '' ? gDocSoNgay(inp('days'))[0] : (int)$g['days'];
  if ($days < 1 || $days > 3660) out(['ok' => false, 'error' => 'Nhập số ngày (từ 1 trở lên).'], 400);
  $nay = shToday();
  $het = (string)$m['end_date'];

  $holdFrom = ''; $holdTo = '';
  if ($g['kind'] === 'baoluu') {
    $holdFrom = (string)inp('hold_from', $nay) ?: $nay;
    if (!gNgay($holdFrom)) out(['ok' => false, 'error' => 'Ngày bắt đầu nghỉ không đúng.'], 400);
    if ($het === '' || $het <= $holdFrom)
      out(['ok' => false, 'error' => 'Gói đã hết hạn trước ngày nghỉ — không có gì để bảo lưu.'], 400);
    if ($m['hold_from'] !== '' && $holdFrom < $m['hold_to'] && $m['hold_from'] < shAddDays($holdFrom, $days))
      out(['ok' => false, 'error' => 'Khách đang có một lần bảo lưu trùng khoảng này (tới ' . $m['hold_to'] . ').'], 409);
    $holdTo = shAddDays($holdFrom, $days);
  }
  /* Nối vào cuối hạn. Đã hết hạn mà được tặng ngày thì tính từ hôm nay. */
  $start = ($het !== '' && $het > $nay) ? $het : $nay;
  $end   = shAddDays($start, $days);
  /* Phí dịch vụ theo bảng giá với nhân viên; số ngày thì nhân viên nhập
     được — bảo lưu bao lâu, cộng dồn bao nhiêu ngày là theo từng khách. */
  $price = gLaQuanLy($u) ? max(0, (int)inp('price', $g['price'])) : (int)$g['price'];
  if (!gLaQuanLy($u) && inp('price') !== null && inp('price') !== '' && (int)inp('price') !== $price) gGiaDoi('Dịch vụ "' . $g['name'] . '"', $price);

  /* Dịch vụ miễn phí (tặng buổi, bảo lưu không thu phí) không đi qua két:
     close_id = 0. Để NULL thì danh sách "trong két ca này" đầy dòng 0đ. */
  db()->prepare('INSERT INTO memberships (member_id, package_id, package_name, kind, days, start_date, end_date,
                   hold_from, hold_to, price, method, employee_id, close_id, note, created_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      ->execute([$mid, (int)$g['id'], $g['name'], $g['kind'], $days, $start, $end, $holdFrom, $holdTo, $price,
                 gPhuongThuc(inp('method')), (int)$u['id'], $price > 0 ? null : 0,
                 trim((string)inp('note', '')), time()]);
  gMemberRefresh($mid);
  shAudit((int)$u['id'], 'service_add', "#$mid {$g['name']} $days ngày, hạn {$het} thành {$end}");
  gXongLuot(['ok' => true, 'end_date' => $end, 'hold_to' => $holdTo, 'days' => $days]);
}

/* Khách bảo lưu 30 ngày nhưng 10 ngày đã quay lại: rút ngắn đợt nghỉ còn
   tới hôm nay, và hạn cũng lùi lại đúng số ngày không nghỉ nữa. Chỉ làm
   được khi dòng bảo lưu là dòng cuối hạn — đã gia hạn nối sau nó rồi thì
   rút ở giữa chuỗi sẽ để lại khoảng trống, quản lý sửa tay thì hơn. */
case 'hold_end': {
  $u  = shRequireUser();
  $id = (int)inp('id', 0);
  db()->beginTransaction();
  $st = db()->prepare('SELECT ms.*, m.end_date mem_end FROM memberships ms JOIN members m ON m.id = ms.member_id WHERE ms.id = ?');
  $st->execute([$id]);
  $r = $st->fetch();
  $nay = shToday();
  if (!$r || $r['kind'] !== 'baoluu') out(['ok' => false, 'error' => 'Không tìm thấy lần bảo lưu này.'], 404);
  if (!($r['hold_from'] <= $nay && $nay < $r['hold_to'])) out(['ok' => false, 'error' => 'Khách không còn trong đợt bảo lưu.'], 400);
  if ($r['end_date'] !== $r['mem_end'])
    out(['ok' => false, 'error' => 'Đã có gói nối sau lần bảo lưu này — nhờ quản lý sửa ngày bằng tay.'], 409);
  $bot = (int)round((strtotime($r['hold_to']) - strtotime($nay)) / 86400);
  db()->prepare('UPDATE memberships SET hold_to = ?, end_date = ?, days = days - ?, note = TRIM(note || ?) WHERE id = ?')
      ->execute([$nay, shAddDays($r['end_date'], -$bot), $bot, ' · đi tập lại ' . date('d/m', strtotime($nay)), $id]);
  gMemberRefresh((int)$r['member_id']);
  shAudit((int)$u['id'], 'hold_end', "#$id bớt $bot ngày");
  db()->commit();
  out(['ok' => true, 'days_back' => $bot]);
}

/* Quản lý chỉnh tay ngày của một gói: tặng thêm ngày, bảo lưu khi khách
   ốm, sửa chỗ lễ tân nhập nhầm. */
/* Đổi cách trả tiền của một gói đã bán (tiền mặt ↔ chuyển khoản) — nhân
   viên hay bấm nhầm. Chỉ đổi đúng cách trả, không đổi gói, giá hay ngày.
   Gói còn nằm trong két đang mở thì máy quầy tự đổi được (két tính lại
   ngay); gói đã chốt ca thì chỉ quản lý, vì biên bản chốt ca đó đã chụp số. */
case 'membership_method': {
  $u  = shRequireUser();
  $id = (int)inp('id', 0);
  $pt = (string)inp('method', '');
  if (!in_array($pt, ['cash', 'transfer'], true)) out(['ok' => false, 'error' => 'Chỉ đổi giữa tiền mặt và chuyển khoản.'], 400);
  db()->beginTransaction();      // đang chốt két thì đợi xong, rồi mới xem gói này đã chốt chưa
  $st = db()->prepare('SELECT * FROM memberships WHERE id = ?');
  $st->execute([$id]);
  $r = $st->fetch();
  if (!$r) out(['ok' => false, 'error' => 'Không tìm thấy gói này.'], 404);
  if (!in_array($r['method'], ['cash', 'transfer'], true) || (int)$r['price'] <= 0)
    out(['ok' => false, 'error' => 'Gói này không thu tiền ở quầy — không có gì để đổi.'], 400);
  if ($r['close_id'] !== null && !gLaQuanLy($u))
    out(['ok' => false, 'code' => 'closed', 'error' => 'Gói này đã chốt ca — nhờ chủ / quản lý đổi.'], 403);
  if ($r['method'] === $pt) { db()->rollBack(); out(['ok' => true, 'same' => true]); }
  db()->prepare('UPDATE memberships SET method = ? WHERE id = ?')->execute([$pt, $id]);
  shAudit((int)$u['id'], 'membership_method', "#$id mem#{$r['member_id']} {$r['package_name']} {$r['price']}: {$r['method']} → $pt"
          . ($r['close_id'] !== null ? " (đã chốt ca #{$r['close_id']})" : ''));
  db()->commit();
  out(['ok' => true]);
}

case 'membership_save': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  db()->beginTransaction();
  $st = db()->prepare('SELECT * FROM memberships WHERE id = ?');
  $st->execute([$id]);
  $r = $st->fetch();
  if (!$r) out(['ok' => false, 'error' => 'Không tìm thấy.'], 404);

  /* Đổi sang gói khác (chỉ với dòng gói tập): lấy tên + số ngày của gói
     mới; giá khách đã đóng giữ nguyên. Không gửi ngày hết hạn thì tự tính
     = ngày bắt đầu + số ngày gói. */
  $goi = null;
  $pid = (int)inp('package_id', 0);
  if ($pid > 0 && $pid !== (int)$r['package_id']) {
    if ($r['kind'] !== 'goi') out(['ok' => false, 'error' => 'Chỉ đổi được gói tập, không đổi được dịch vụ.'], 400);
    $st = db()->prepare("SELECT * FROM packages WHERE id = ? AND kind = 'goi'");
    $st->execute([$pid]);
    $goi = $st->fetch();
    if (!$goi) out(['ok' => false, 'error' => 'Không tìm thấy gói này.'], 404);
  }
  $start = (string)inp('start_date', $r['start_date']);
  if ($start !== '' && !gNgay($start)) out(['ok' => false, 'error' => 'Ngày bắt đầu không đúng.'], 400);
  $soNgay = $goi ? (int)$goi['days'] : (int)$r['days'];
  $end   = (string)inp('end_date', '');
  if ($end === '') $end = ($start !== '' && $soNgay > 0 && $r['kind'] === 'goi') ? shAddDays($start, $soNgay) : $r['end_date'];
  if (!gNgay($end)) out(['ok' => false, 'error' => 'Ngày hết hạn không đúng.'], 400);
  if ($start !== '' && $end <= $start) out(['ok' => false, 'error' => 'Ngày hết hạn phải sau ngày bắt đầu.'], 400);

  /* Sửa số tiền (dòng khách đóng tiền mặt / chuyển khoản, không phải dòng
     nhập từ piGym). Dòng thuộc ca CHƯA chốt: két ca này tự tính lại theo số
     mới. Dòng đã chốt: biên bản chốt giữ số cũ; phần chênh khách đưa / quán
     trả bằng tiền mặt ngay bây giờ thì ghi một dòng "Thu vào" (âm nếu trả
     lại) vào két ca đang chạy — không ghi "Chi" vì Chi bị trừ vào lợi nhuận,
     mà doanh thu gói đã theo số mới rồi. */
  $giaCu = (int)$r['price'];
  $gia = $giaCu;
  if (inp('price') !== null && inp('price') !== '') {
    $gia = (int)inp('price');
    if ($gia < 0 || $gia > 100000000) out(['ok' => false, 'error' => 'Số tiền không hợp lệ.'], 400);
    if ($gia !== $giaCu && ($r['kind'] !== 'goi' || !in_array($r['method'], ['cash', 'transfer'], true)))
      out(['ok' => false, 'error' => $r['kind'] !== 'goi' ? 'Chỉ sửa số tiền của gói tập.' : 'Dòng này nhập từ danh sách cũ — không sửa số tiền được.'], 400);
  }
  $vaoKet = $gia !== $giaCu && $r['close_id'] !== null && inp('chenh') === 'ket';

  $pdo = db();
  $pdo->prepare('UPDATE memberships SET start_date = ?, end_date = ?, note = ?, price = ? WHERE id = ?')
      ->execute([$start, $end, trim((string)inp('note', $r['note'])), $gia, $id]);
  if ($vaoKet) {
    $st = $pdo->prepare('SELECT name FROM members WHERE id = ?');
    $st->execute([(int)$r['member_id']]);
    $tenKh = (string)$st->fetchColumn();
    $pdo->prepare("INSERT INTO expenses (employee_id, amount, reason, kind, created_at) VALUES (?,?,?,'thu',?)")
        ->execute([(int)$u['id'], $gia - $giaCu, mb_substr(($gia > $giaCu ? 'Khách đóng thêm' : 'Trả lại khách')
                   . " — sửa gói $tenKh (" . ($goi ? $goi['name'] : $r['package_name']) . ')', 0, 200), time()]);
  }
  $dich = $r['end_date'] !== '' ? gDoiChuoi($r, (string)$r['end_date'], gSoNgayGiua((string)$r['end_date'], $end)) : 0;
  if ($goi)
    $pdo->prepare('UPDATE memberships SET package_id = ?, package_name = ?, days = ? WHERE id = ?')
        ->execute([(int)$goi['id'], $goi['name'], (int)$goi['days'], $id]);
  gMemberRefresh((int)$r['member_id']);
  $pdo->commit();
  shAudit((int)$u['id'], 'membership_save', "#$id " . ($goi ? "gói {$r['package_name']} → {$goi['name']}, " : '')
                                        . "{$r['start_date']}→{$r['end_date']} thành {$start}→$end"
                                        . ($gia !== $giaCu ? ", tiền $giaCu → $gia" . ($r['close_id'] !== null ? ($vaoKet ? ' (chênh vào két)' : ' (không qua két)') : '') : '')
                                        . ($dich ? ", dời $dich gói nối sau" : ''));
  out(['ok' => true, 'start_date' => $start, 'end_date' => $end, 'shifted' => $dich]);
}

/* Xoá gói đã bán: chỉ chủ / quản lý. Máy quầy bán gói, thu tiền rồi tự
   xoá là tiền ra khỏi két mà không ai biết — bán nhầm thì nhờ quản lý xoá
   (điện thoại quản lý xoá được ngay). */
case 'membership_del': {
  $u  = shRequireUser();
  if (!gLaQuanLy($u)) out(['ok' => false, 'error' => 'Xoá gói đã bán cần quản lý — bán nhầm thì báo quản lý xoá.'], 403);
  $id = (int)inp('id', 0);
  db()->beginTransaction();      // hai máy cùng xoá một gói: máy sau phải thấy gói đã mất, không dời ngày lần nữa
  $st = db()->prepare('SELECT * FROM memberships WHERE id = ?');
  $st->execute([$id]);
  $r = $st->fetch();
  if (!$r) out(['ok' => false, 'error' => 'Không tìm thấy.'], 404);
  gDungDong($r);
  gDuocXoa($u, $r['close_id'] === null ? null : (int)$r['close_id'], $r['employee_id']);
  db()->prepare('DELETE FROM memberships WHERE id = ?')->execute([$id]);
  $dich = $r['start_date'] !== '' && $r['end_date'] !== ''
        ? gDoiChuoi($r, (string)$r['end_date'], -gSoNgayGiua((string)$r['start_date'], (string)$r['end_date'])) : 0;
  gMemberRefresh((int)$r['member_id']);
  db()->commit();
  shAudit((int)$u['id'], 'membership_del', "#$id mem#{$r['member_id']} {$r['package_name']} {$r['price']}" . ($dich ? " · dời $dich gói nối sau" : ''));
  out(['ok' => true, 'shifted' => $dich]);
}

/* Chuyển từ phần mềm piGym sang: một file JSON dựng sẵn từ hai báo cáo xuất
   của piGym (danh sách khách + khách – dịch vụ), mỗi khách kèm cả lịch sử gói.
   Máy gửi lên từng phần vài trăm khách cho nhẹ.

   Nhập lại lần nữa không sinh trùng: khách đã nhập mang pg_id = mã piGym,
   gặp lại thì bỏ qua. Khách lễ tân đã tạo tay trên app mà trùng cả số điện
   thoại lẫn tên thì gộp vào người đó, không tạo người thứ hai.

   Gói nhập vào là method 'import', close_id = 0: không chui vào két, không
   tính doanh thu — tiền đó piGym đã thu. Giá vẫn ghi để xem lại lịch sử. */
case 'pigym_import': {
  $u   = shRequireManager();
  $xem = (bool)inp('preview', true);
  $ds  = inp('members', []);
  if (!is_array($ds) || count($ds) > 1500) out(['ok' => false, 'error' => 'Gửi mỗi lần tối đa 1500 khách.'], 400);
  $nay = shToday();

  $goi = [];
  foreach (db()->query('SELECT id, name FROM packages')->fetchAll() as $p) $goi[gKhongDau($p['name'])] = (int)$p['id'];
  $timMa = db()->prepare('SELECT id FROM members WHERE pg_id = ?');
  $timSo = db()->prepare('SELECT id, name_kd, fp_code, note FROM members WHERE phone = ? AND pg_id = 0');
  $themKh = db()->prepare('INSERT INTO members (name, name_kd, phone, fp_code, note, pg_id, created_by, created_at)
                           VALUES (?,?,?,?,?,?,?,?)');
  $gop   = db()->prepare("UPDATE members SET pg_id = ?, fp_code = CASE WHEN fp_code = '' THEN ? ELSE fp_code END,
                                  note = TRIM(note || CASE WHEN note = '' OR ? = '' THEN '' ELSE ' · ' END || ?) WHERE id = ?");
  $themGoi = db()->prepare("INSERT INTO memberships (member_id, package_id, package_name, kind, days, start_date, end_date,
                              price, method, employee_id, close_id, note, created_at) VALUES (?,?,?,?,?,?,?,?,'import',?,0,?,?)");

  $kq = ['add' => 0, 'merge' => 0, 'skip' => 0, 'ms' => 0, 'active' => 0, 'rows' => [],
         'upd' => 0, 'ms_add' => 0, 'ms_del' => 0, 'keep' => 0, 'changed' => []];

  /* Cập nhật đầy đủ (file dựng thẳng từ CSDL piGym, có mã khách cho từng lượt
     gói): khách đã nhập rồi thì đồng bộ lại các lượt gói NHẬP TỪ piGym cho
     đúng y piGym — thêm lượt mới đăng ký bên piGym, bỏ lượt lần nhập Excel
     trước ghép nhầm (ghép theo tên). Gói bán trên web (tiền mặt / chuyển
     khoản) không đụng tới. Khách nào quản lý đã sửa / xoá tay gói nhập trên
     web thì giữ nguyên cả khách, không đồng bộ. */
  $du = (bool)inp('full', false);
  $giuKhach = [];
  if ($du) {
    foreach (db()->query("SELECT action, detail FROM audit_log WHERE action IN ('membership_save','membership_del')")->fetchAll() as $a) {
      if ($a['action'] === 'membership_del' && preg_match('/mem#(\d+)/', $a['detail'], $mm)) $giuKhach[(int)$mm[1]] = 1;
      elseif (preg_match('/^#(\d+)/', $a['detail'], $mm)) {
        $st = db()->prepare("SELECT member_id FROM memberships WHERE id = ? AND method = 'import'");
        $st->execute([(int)$mm[1]]);
        if ($x = $st->fetchColumn()) $giuKhach[(int)$x] = 1;
      }
    }
  }
  $layGoiCu = db()->prepare("SELECT id, start_date, end_date, package_name FROM memberships WHERE member_id = ? AND method = 'import'");
  $hetWeb   = db()->prepare("SELECT COALESCE(MAX(end_date), '') FROM memberships WHERE member_id = ? AND method <> 'import'");
  $layKh    = db()->prepare('SELECT id, name, end_date, note FROM members WHERE pg_id = ?');
  $xoaGoi   = db()->prepare('DELETE FROM memberships WHERE id = ?');
  $suaGhi   = db()->prepare('UPDATE members SET note = ? WHERE id = ?');
  if (!$xem) db()->beginTransaction();
  foreach ($ds as $m) {
    $ma   = (int)($m['c'] ?? 0);
    $ten  = trim((string)($m['n'] ?? ''));
    $so   = shPhone((string)($m['p'] ?? ''));
    $ghi  = trim((string)($m['note'] ?? ''));
    $goiS = is_array($m['ms'] ?? null) ? $m['ms'] : [];
    if ($ma <= 0 || $ten === '') { $kq['skip']++; continue; }
    $kd = gKhongDau($ten);
    $het = '';
    foreach ($goiS as $g) if (gNgay((string)($g[3] ?? '')) && $g[3] > $het) $het = $g[3];

    $timMa->execute([$ma]);
    if ($timMa->fetchColumn()) {
      if (!$du) { $kq['skip']++; continue; }
      $layKh->execute([$ma]);
      $kh = $layKh->fetch();
      $mid = (int)$kh['id'];
      if (isset($giuKhach[$mid])) { $kq['keep']++; continue; }
      $khoa = function ($bd, $het, $ten) { return $bd . '|' . $het . '|' . gKhongDau(trim((string)$ten)); };
      /* Đếm theo số lần: piGym có khi ghi trùng hai lượt y hệt — giữ đủ cả hai. */
      $moi = [];
      foreach ($goiS as $g) if (is_array($g) && gNgay((string)($g[3] ?? '')))
        $moi[$khoa(gNgay((string)($g[2] ?? '')) ? (string)$g[2] : '', (string)$g[3], $g[0])][] = $g;
      $layGoiCu->execute([$mid]);
      $dung = []; $bo = [];
      foreach ($layGoiCu->fetchAll() as $r) {
        $k = $khoa($r['start_date'], $r['end_date'], $r['package_name']);
        if (count($moi[$k] ?? []) > ($dung[$k] ?? 0)) $dung[$k] = ($dung[$k] ?? 0) + 1; else $bo[] = (int)$r['id'];
      }
      $them = [];
      foreach ($moi as $k => $ds) foreach (array_slice($ds, $dung[$k] ?? 0) as $g) $them[] = $g;
      /* Gói giờ ghép đúng theo mã khách — bỏ dòng nhắc "ghép theo ước đoán". */
      $ghiMoi = trim(preg_replace('/\s*(·\s*)?piGym có \d+ khách cùng tên "[^"]*": \d+ lượt gói ghép theo ước đoán, hỏi lại khách khi gia hạn\s*/u', ' ', (string)$kh['note']));
      $ghiMoi = trim(preg_replace('/^·\s*|\s*·$/u', '', $ghiMoi));
      if (!$xem && $ghiMoi !== (string)$kh['note']) $suaGhi->execute([$ghiMoi, $mid]);
      if (!$them && !$bo) { $kq['skip']++; continue; }
      $kq['upd']++; $kq['ms_add'] += count($them); $kq['ms_del'] += count($bo);
      $hetWeb->execute([$mid]);
      $hetMoi = (string)$hetWeb->fetchColumn();
      foreach ($moi as $ds) foreach ($ds as $g) if ($g[3] > $hetMoi) $hetMoi = (string)$g[3];
      if ($hetMoi !== (string)$kh['end_date'] && ($hetMoi > $nay || (string)$kh['end_date'] > $nay) && count($kq['changed']) < 400)
        $kq['changed'][] = ['id' => $mid, 'code' => $ma, 'name' => $kh['name'], 'from' => (string)$kh['end_date'], 'to' => $hetMoi,
                            'add' => count($them), 'del' => count($bo)];
      if ($xem) continue;
      foreach ($bo as $x) $xoaGoi->execute([$x]);
      foreach ($them as $g) {
        $tenGoi = trim((string)$g[0]);
        $themGoi->execute([$mid, $goi[gKhongDau($tenGoi)] ?? null, $tenGoi, ($g[1] ?? '') === 'congngay' ? 'congngay' : 'goi',
                           (int)($g[4] ?? 0), gNgay((string)($g[2] ?? '')) ? (string)$g[2] : '', (string)$g[3],
                           (int)($g[5] ?? 0), (int)$u['id'], (string)($g[7] ?? 'piGym'), (int)($g[6] ?? 0) ?: time()]);
      }
      gMemberRefresh($mid);
      continue;
    }
    $cu = null;
    if ($so !== '') {
      $timSo->execute([$so]);
      foreach ($timSo->fetchAll() as $r) if ($r['name_kd'] === $kd) { $cu = $r; break; }
    }
    $kq[$cu ? 'merge' : 'add']++;
    $kq['ms'] += count($goiS);
    if ($het > $nay) $kq['active']++;
    if (count($kq['rows']) < 400 && $het > $nay)
      $kq['rows'][] = ['code' => $ma, 'name' => $ten, 'phone' => $so,
                       'end_date' => $het, 'n' => count($goiS), 'merge' => (bool)$cu];
    if ($xem) continue;

    if ($cu) {
      $mid = (int)$cu['id'];
      $gop->execute([$ma, (string)$ma, $ghi, $ghi, $mid]);
    } else {
      $themKh->execute([$ten, $kd, $so, (string)$ma, $ghi, $ma, (int)$u['id'], (int)($m['t'] ?? 0) ?: time()]);
      $mid = (int)db()->lastInsertId();
    }
    foreach ($goiS as $g) {
      /* [tên gói, loại, bắt đầu, hết tác dụng, số ngày, tiền, lúc đăng ký, ghi chú] */
      if (!is_array($g) || !gNgay((string)($g[3] ?? ''))) continue;
      $tenGoi = trim((string)$g[0]);
      $loai   = ($g[1] ?? '') === 'congngay' ? 'congngay' : 'goi';
      $bd     = gNgay((string)($g[2] ?? '')) ? (string)$g[2] : '';
      $themGoi->execute([$mid, $goi[gKhongDau($tenGoi)] ?? null, $tenGoi, $loai, (int)($g[4] ?? 0), $bd, (string)$g[3],
                         (int)($g[5] ?? 0), (int)$u['id'], (string)($g[7] ?? 'piGym'), (int)($g[6] ?? 0) ?: time()]);
    }
    gMemberRefresh($mid);
  }
  if (!$xem) {
    db()->commit();
    shAudit((int)$u['id'], 'pigym_import', "thêm {$kq['add']}, gộp {$kq['merge']}, bỏ {$kq['skip']}, {$kq['ms']} lượt gói"
            . ($du ? ", cập nhật {$kq['upd']} khách (+{$kq['ms_add']} / −{$kq['ms_del']} lượt), giữ {$kq['keep']}" : ''));
  }
  out(['ok' => true, 'saved' => !$xem] + $kq);
}

/* Vân tay + ảnh chân dung từ piGym: file dựng từ CSDL của piGym (bảng
   FingerPrints) và thư mục ảnh Upload (ảnh đặt tên theo mã khách). Ghép vào
   hội viên bằng mã piGym (pg_id); khách lễ tân tạo tay mà đã gõ mã vân tay
   (fp_code) thì ghép theo mã đó. Khách đã có vân tay / ảnh trên app thì
   KHÔNG đè — mẫu lấy ở quầy mới hơn mẫu của piGym.
   Gửi từng phần: vân tay ~1000 khách / lần, ảnh ~60 tấm / lần. Xem trước
   thì máy chỉ gửi mã ảnh (không gửi ảnh) cho nhẹ. */
case 'pigym_vantay': {
  $u   = shRequireManager();
  $xem = (bool)inp('preview', true);
  $fps = inp('fps', []);
  $phs = inp('photos', []);
  if (!is_array($fps) || !is_array($phs) || count($fps) > 1500 || count($phs) > ($xem ? 6000 : 120))
    out(['ok' => false, 'error' => 'Gửi mỗi lần tối đa 1500 vân tay, 120 ảnh.'], 400);

  $timMa = db()->prepare('SELECT id FROM members WHERE pg_id = ?');
  $timFp = db()->prepare("SELECT id FROM members WHERE pg_id = 0 AND fp_code = ?");
  $ai = function (int $ma) use ($timMa, $timFp): int {
    $timMa->execute([$ma]);
    $id = (int)$timMa->fetchColumn();
    if ($id) return $id;
    $timFp->execute([(string)$ma]);
    $ds = $timFp->fetchAll();
    return count($ds) === 1 ? (int)$ds[0]['id'] : 0;
  };
  $coFp  = db()->prepare('SELECT 1 FROM member_fps WHERE member_id = ? AND finger = 0');
  $coAnh = db()->prepare('SELECT 1 FROM member_photos WHERE member_id = ?');
  $themFp  = db()->prepare("INSERT INTO member_fps (member_id, finger, fir, source, employee_id, created_at) VALUES (?,0,?,'pigym',?,?)");
  $themAnh = db()->prepare("INSERT INTO member_photos (member_id, photo, source, employee_id, created_at) VALUES (?,?,'pigym',?,?)");

  $kq = ['fp_add' => 0, 'fp_have' => 0, 'fp_none' => 0, 'fp_bad' => 0,
         'ph_add' => 0, 'ph_have' => 0, 'ph_none' => 0, 'ph_bad' => 0, 'none' => []];
  if (!$xem) db()->beginTransaction();
  foreach ($fps as $r) {
    $ma = (int)($r[0] ?? 0); $fir = (string)($r[1] ?? '');
    if ($ma <= 0 || !gFirHopLe($fir)) { $kq['fp_bad']++; continue; }
    $mid = $ai($ma);
    if (!$mid) { $kq['fp_none']++; if (count($kq['none']) < 30) $kq['none'][] = $ma; continue; }
    $coFp->execute([$mid]);
    if ($coFp->fetchColumn()) { $kq['fp_have']++; continue; }
    $kq['fp_add']++;
    if (!$xem) $themFp->execute([$mid, $fir, (int)$u['id'], time()]);
  }
  foreach ($phs as $r) {
    $ma = (int)($r[0] ?? 0); $a = (string)($r[1] ?? '');
    if ($ma <= 0 || (!$xem && !gAnhHopLe($a))) { $kq['ph_bad']++; continue; }
    $mid = $ai($ma);
    if (!$mid) { $kq['ph_none']++; continue; }
    $coAnh->execute([$mid]);
    if ($coAnh->fetchColumn()) { $kq['ph_have']++; continue; }
    $kq['ph_add']++;
    if (!$xem) $themAnh->execute([$mid, $a, (int)$u['id'], time()]);
  }
  if (!$xem) {
    db()->commit();
    if ($kq['fp_add'] + $kq['ph_add'])
      shAudit((int)$u['id'], 'pigym_vantay', "vân tay +{$kq['fp_add']}, ảnh +{$kq['ph_add']}");
  }
  out(['ok' => true, 'saved' => !$xem] + $kq);
}

/* Ảnh chân dung chụp ở quầy. Khách chưa có ảnh thì ai cũng thêm được; đã
   có thì chỉ chủ / quản lý đổi — ảnh là thứ để nhận mặt, đổi được ảnh là
   cho người khác tập ké bằng vân tay / hồ sơ của khách. */
case 'member_photo_save': {
  $u   = shRequireUser();
  $mid = (int)inp('id', 0);
  $a   = (string)inp('photo', '');
  if (!gAnhHopLe($a)) out(['ok' => false, 'error' => 'Ảnh không đọc được — chụp lại.'], 400);
  $st = db()->prepare('SELECT 1 FROM members WHERE id = ?');
  $st->execute([$mid]);
  if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);
  $st = db()->prepare('SELECT 1 FROM member_photos WHERE member_id = ?');
  $st->execute([$mid]);
  $da = (bool)$st->fetchColumn();
  /* Từ 30/11 nhân viên quầy được chụp lại ảnh (ảnh piGym cũ, mờ, khách đổi
     kiểu tóc…). Mỗi lần đổi đều ghi nhật ký ai đổi; xoá ảnh vẫn chỉ quản lý. */
  if ($da) gCatAnhCu($mid, 'doi', (int)$u['id']);
  db()->prepare("INSERT OR REPLACE INTO member_photos (member_id, photo, source, employee_id, created_at) VALUES (?,?,'app',?,?)")
      ->execute([$mid, $a, (int)$u['id'], time()]);
  shAudit((int)$u['id'], 'member_photo', ($da ? 'đổi' : 'thêm') . " ảnh #$mid");
  out(['ok' => true]);
}

case 'member_photo_del': {
  $u   = shRequireManager();
  $mid = (int)inp('id', 0);
  gCatAnhCu($mid, 'xoa', (int)$u['id']);
  db()->prepare('DELETE FROM member_photos WHERE member_id = ?')->execute([$mid]);
  shAudit((int)$u['id'], 'member_photo_del', "#$mid");
  out(['ok' => true]);
}

/* Lấy lại ảnh cũ gần nhất (lỡ xoá / chụp đè ảnh xấu). Ảnh đang có, nếu
   có, đổi chỗ vào thùng — bấm lần nữa là về lại ảnh vừa rồi. */
case 'member_photo_restore': {
  $u   = shRequireManager();
  $mid = (int)inp('id', 0);
  $st  = db()->prepare('SELECT * FROM member_photos_old WHERE member_id = ? ORDER BY created_at DESC, id DESC LIMIT 1');
  $st->execute([$mid]);
  $cu = $st->fetch();
  if (!$cu) out(['ok' => false, 'error' => 'Không còn ảnh cũ nào của khách này.'], 404);
  $pdo = db();
  $pdo->beginTransaction();
  gCatAnhCu($mid, 'doi', (int)$u['id']);
  $pdo->prepare('INSERT OR REPLACE INTO member_photos (member_id, photo, source, employee_id, created_at) VALUES (?,?,?,?,?)')
      ->execute([$mid, $cu['photo'], $cu['source'], (int)$u['id'], (int)$cu['taken_at'] ?: time()]);
  $pdo->prepare('DELETE FROM member_photos_old WHERE id = ?')->execute([(int)$cu['id']]);
  $pdo->commit();
  shAudit((int)$u['id'], 'member_photo_restore', "#$mid");
  out(['ok' => true]);
}

/* Dữ liệu cho chế độ mất mạng ở máy quầy: thông tin gọn của mọi khách có
   vân tay (tên, hạn, bảo lưu, nợ, ghi chú) + mốc giờ ảnh. Ảnh lấy riêng
   (photos = [id…], tối đa 120 / lần), máy quầy chỉ xin ảnh mới / đổi. */
case 'fp_offline': {
  gVaiQuay();
  $ids = inp('photos');
  if (is_array($ids)) {
    $ids = array_slice(array_values(array_unique(array_map('intval', $ids))), 0, 120);
    $ra = [];
    if ($ids) {
      $st = db()->prepare('SELECT member_id, photo, created_at FROM member_photos WHERE member_id IN ('
                          . implode(',', array_fill(0, count($ids), '?')) . ')');
      $st->execute($ids);
      foreach ($st->fetchAll() as $r) $ra[] = [(int)$r['member_id'], (int)$r['created_at'], $r['photo']];
    }
    out(['ok' => true, 'photos' => $ra]);
  }
  $no = [];
  foreach (db()->query("SELECT member_id, SUM(total) t FROM sales WHERE method = 'debt' AND member_id IS NOT NULL GROUP BY member_id") as $r)
    $no[(int)$r['member_id']] = (int)$r['t'];
  foreach (db()->query('SELECT member_id, SUM(amount) t FROM debt_payments GROUP BY member_id') as $r)
    $no[(int)$r['member_id']] = ($no[(int)$r['member_id']] ?? 0) - (int)$r['t'];
  $ds = [];
  foreach (db()->query('SELECT m.id, m.name, m.end_date, m.package_name, m.hold_from, m.hold_to, m.kind, m.note,
                               COALESCE(p.created_at, 0) pa
                          FROM members m LEFT JOIN member_photos p ON p.member_id = m.id
                         WHERE m.id IN (SELECT member_id FROM member_fps)') as $r)
    $ds[] = [(int)$r['id'], $r['name'], $r['end_date'], $r['package_name'], $r['hold_from'], $r['hold_to'],
             $r['kind'], $r['note'], max(0, $no[(int)$r['id']] ?? 0), (int)$r['pa']];
  /* Máy quầy gửi kèm dấu của bản nó đang giữ: không có gì đổi thì chỉ trả
     lại dấu (vài chục byte) thay vì ~400KB. */
  $dau = substr(sha1(json_encode($ds)), 0, 16);
  if ((string)inp('h', '') === $dau) out(['ok' => true, 'same' => true, 'h' => $dau, 'at' => time()]);
  out(['ok' => true, 'rows' => $ds, 'h' => $dau, 'today' => shToday(), 'at' => time()]);
}

/* Bộ mẫu cho chương trình vân tay ở máy quầy. Xếp khách còn hạn lên đầu,
   rồi tới người vừa hết hạn — máy quầy so lần lượt và dừng ở người khớp
   đầu tiên, nên khách đang tập được nhận ra nhanh nhất. check = 1: chỉ hỏi
   dấu phiên bản (vài chục byte) để khỏi tải lại 3-4MB mẫu mỗi lần. */
case 'fp_templates': {
  gVaiQuay();
  $ver = gFpVersion();
  if (inp('check')) out(['ok' => true, 'version' => $ver]);
  $st = db()->prepare('SELECT f.member_id, f.finger, f.fir FROM member_fps f JOIN members m ON m.id = f.member_id
                        ORDER BY (m.end_date >= ?) DESC, m.end_date DESC, f.member_id, f.finger');
  $st->execute([shToday()]);
  $ds = array_map(function ($r) { return [(int)$r['member_id'], (int)$r['finger'], $r['fir']]; }, $st->fetchAll());
  $dem = db()->prepare('SELECT COUNT(*) FROM member_fps f JOIN members m ON m.id = f.member_id WHERE m.end_date >= ?');
  $dem->execute([shToday()]);
  $conHan = (int)$dem->fetchColumn();
  /* Máy quầy so theo 3 vòng (danh sách đã xếp sẵn đúng thứ tự này):
       vòng 1: khách còn hạn                    — mẫu [0, uu)
       vòng 2: khách hết hạn trong 3 tháng      — mẫu [uu, uu2) (hay quay lại gia hạn)
       vòng 3: khách cũ còn lại                 — mẫu [uu2, hết) */
  $dem->execute([shAddDays(shToday(), -90)]);
  out(['ok' => true, 'version' => $ver, 'active' => $conHan, 'uu' => $conHan, 'uu2' => (int)$dem->fetchColumn(), 'rows' => $ds]);
}

/* Lưu mẫu vân tay vừa lấy ở quầy. Chưa có mẫu ngón đó thì máy quầy tự lưu;
   đã có thì chỉ chủ / quản lý thay — thay được mẫu là cho người khác quét
   tay mình vào hồ sơ của khách. */
case 'member_fp_save': {
  $u    = gVaiQuay();
  $mid  = (int)inp('id', 0);
  $ngon = (int)inp('finger', 0);
  $fir  = (string)inp('fir', '');
  if ($ngon < 0 || $ngon > 1) out(['ok' => false, 'error' => 'Mỗi khách lưu tối đa 2 ngón.'], 400);
  if (!gFirHopLe($fir)) out(['ok' => false, 'error' => 'Mẫu vân tay không đọc được — lấy lại.'], 400);
  $st = db()->prepare('SELECT 1 FROM members WHERE id = ?');
  $st->execute([$mid]);
  if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);
  $st = db()->prepare('SELECT 1 FROM member_fps WHERE member_id = ? AND finger = ?');
  $st->execute([$mid, $ngon]);
  $da = (bool)$st->fetchColumn();
  /* Lấy lại (đè mẫu cũ): máy quầy làm được nhưng có giới hạn mỗi ngày; mẫu
     cũ không mất mà vào thùng, quản lý xem ở màn "Vân tay lấy lại" và khôi
     phục nếu bị lấy bừa. Lấy vân tay người khác đè vào thì chương trình quầy
     đã chặn trước (vân tay trùng hồ sơ khác). */
  $ql = gLaQuanLy($u);
  if ($da && !$ql && gLuotLayLaiCon() <= 0)
    out(['ok' => false, 'code' => 'het_luot', 'error' => 'Máy quầy đã dùng hết lượt lấy lại vân tay hôm nay — nhờ chủ / quản lý lấy lại.'], 403);
  $pdo = db();
  $pdo->beginTransaction();
  if ($da) gCatVanTayCu($mid, $ngon, 'lay_lai', $u, $ql ? 'ok' : '');
  $pdo->prepare("INSERT OR REPLACE INTO member_fps (member_id, finger, fir, source, employee_id, created_at) VALUES (?,?,?,'app',?,?)")
      ->execute([$mid, $ngon, $fir, (int)$u['id'], time()]);
  $pdo->prepare("UPDATE members SET no_fp = 0 WHERE id = ?")->execute([$mid]);
  $pdo->commit();
  shAudit((int)$u['id'], 'member_fp_save', ($da ? 'lấy lại' : 'thêm') . " vân tay #$mid ngón $ngon");
  out(['ok' => true, 'fps' => gVanTay($mid), 'version' => gFpVersion(), 'fp_retake_left' => $ql ? null : gLuotLayLaiCon()]);
}

/* Khách vừa quét vân tay ở quầy: ghi lượt vào (quét lại trong 30 phút chỉ
   tính một lượt) và trả về đủ thứ để lễ tân nhìn: ảnh, hạn, nợ, quá hạn. */
case 'fp_hit': {
  $u   = gVaiQuay();
  $mid = (int)inp('member_id', 0);
  $st  = db()->prepare('SELECT * FROM members WHERE id = ?');
  $st->execute([$mid]);
  $m = $st->fetch();
  if (!$m) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);
  /* at: lượt quét lúc mất mạng, máy quầy gửi lại sau — ghi đúng giờ quét
     (chỉ nhận trong 7 ngày qua, không nhận giờ tương lai). */
  $luc = (int)inp('at', 0);
  $sau = $luc > 0;
  if (!$sau || $luc > time() + 60 || $luc < time() - 7 * 86400) $luc = time();
  $st = db()->prepare('SELECT at FROM checkins WHERE member_id = ? AND at > ? AND at < ? ORDER BY at DESC LIMIT 1');
  $st->execute([$mid, $luc - 1800, $luc + 1800]);
  $cu = $st->fetchColumn();
  if ($cu === false && (string)inp('via', 'fp') !== 'thu')
    db()->prepare('INSERT INTO checkins (member_id, day, at, via, employee_id) VALUES (?,?,?,?,?)')
        ->execute([$mid, shToday($luc), $luc, $sau ? 'fp_mat_mang' : 'fp', (int)$u['id']]);
  if ($sau) out(['ok' => true, 'again' => $cu !== false]);
  $st = db()->prepare('SELECT photo FROM member_photos WHERE member_id = ?');
  $st->execute([$mid]);
  $anh = (string)($st->fetchColumn() ?: '');
  $st = db()->prepare('SELECT COUNT(*) FROM checkins WHERE day = ?');
  $st->execute([shToday()]);
  out(['ok' => true, 'member' => gMemberRow($m), 'photo' => $anh, 'again' => $cu !== false,
       'today' => (int)$st->fetchColumn(), 'at' => time()]);
}

/* Số lượt vào hôm nay + vài lượt gần nhất (màn Quầy). */
case 'checkins_today': {
  gVaiQuay();
  $st = db()->prepare('SELECT c.member_id, c.at, m.name, m.end_date FROM checkins c JOIN members m ON m.id = c.member_id
                        WHERE c.day = ? ORDER BY c.at DESC');
  $st->execute([shToday()]);
  $ds = $st->fetchAll();
  out(['ok' => true, 'count' => count($ds), 'today' => shToday(),
       'rows' => array_map(function ($r) { return ['member_id' => (int)$r['member_id'], 'at' => (int)$r['at'],
                                                    'name' => $r['name'], 'end_date' => $r['end_date']]; }, array_slice($ds, 0, 12))]);
}

/* Xoá mẫu vân tay (lấy lại ở quầy sau) — chỉ chủ / quản lý. */
case 'member_fp_del': {
  $u   = shRequireManager();
  $mid = (int)inp('id', 0);
  $ngon = (int)inp('finger', 0);
  gCatVanTayCu($mid, $ngon, 'xoa', $u, 'ok');
  db()->prepare('DELETE FROM member_fps WHERE member_id = ? AND finger = ?')->execute([$mid, $ngon]);
  shAudit((int)$u['id'], 'member_fp_del', "#$mid ngón $ngon");
  out(['ok' => true, 'fps' => gVanTay($mid)]);
}

/* Màn "Vân tay lấy lại" (chủ / quản lý): các lần máy quầy lấy lại vân tay
   chờ xem, và lịch sử thùng mẫu cũ 30 ngày. */
case 'fp_old_list': {
  shRequireManager();
  $cot = "o.id, o.member_id, o.finger, o.source, o.taken_at, o.why, o.by_staff, o.created_at, o.status, o.reviewed_at,
          m.name member, m.phone, m.end_date, e.name who, t.name taken_who, r.name reviewer,
          (SELECT f.created_at FROM member_fps f WHERE f.member_id = o.member_id AND f.finger = o.finger) now_at";
  $tu  = 'FROM member_fps_old o JOIN members m ON m.id = o.member_id
          LEFT JOIN employees e ON e.id = o.employee_id LEFT JOIN employees t ON t.id = o.taken_by
          LEFT JOIN employees r ON r.id = o.reviewed_by';
  $sua = function ($r) {
    foreach (['id', 'member_id', 'finger', 'taken_at', 'by_staff', 'created_at', 'reviewed_at', 'now_at'] as $k)
      $r[$k] = $r[$k] === null ? null : (int)$r[$k];
    $r['phone'] = gXemDuSo() ? $r['phone'] : gAnSo((string)$r['phone']);
    return $r;
  };
  $cho = array_map($sua, db()->query("SELECT $cot, (SELECT photo FROM member_photos p WHERE p.member_id = o.member_id) photo
                                        $tu WHERE o.status = '' ORDER BY o.id")->fetchAll());
  $xong = array_map($sua, db()->query("SELECT $cot $tu WHERE o.status <> '' AND o.created_at >= " . (time() - 30 * 86400)
                                     . ' ORDER BY COALESCE(o.reviewed_at, o.created_at) DESC LIMIT 60')->fetchAll());
  out(['ok' => true, 'pending' => $cho, 'done' => $xong, 'left' => gLuotLayLaiCon()]);
}

/* Xem xong một lần lấy lại: 'ok' = giữ mẫu mới; 'restore' = đưa mẫu cũ về
   dùng lại (mẫu đang dùng chuyển vào thùng, khôi phục ngược được). */
case 'fp_old_review': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT * FROM member_fps_old WHERE id = ?');
  $st->execute([$id]);
  $o = $st->fetch();
  if (!$o) out(['ok' => false, 'error' => 'Không tìm thấy mẫu này (có thể đã quá 90 ngày).'], 404);
  $mid = (int)$o['member_id']; $ngon = (int)$o['finger'];
  $pdo = db();
  $pdo->beginTransaction();
  if (inp('act') === 'restore') {
    if ($o['status'] === 'restored') { $pdo->rollBack(); out(['ok' => false, 'error' => 'Mẫu này đã được khôi phục rồi.'], 409); }
    gCatVanTayCu($mid, $ngon, 'khoi_phuc', $u, 'ok');
    $pdo->prepare('INSERT OR REPLACE INTO member_fps (member_id, finger, fir, source, employee_id, created_at) VALUES (?,?,?,?,?,?)')
        ->execute([$mid, $ngon, $o['fir'], $o['source'], $o['taken_by'], (int)$o['taken_at'] ?: time()]);
    $pdo->prepare("UPDATE member_fps_old SET status = 'restored', reviewed_by = ?, reviewed_at = ? WHERE id = ?")
        ->execute([(int)$u['id'], time(), $id]);
    $pdo->commit();
    shAudit((int)$u['id'], 'fp_restore', "#$mid ngón $ngon (thùng #$id)");
    out(['ok' => true, 'version' => gFpVersion()]);
  }
  $pdo->prepare("UPDATE member_fps_old SET status = 'ok', reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = ''")
      ->execute([(int)$u['id'], time(), $id]);
  $pdo->commit();
  out(['ok' => true]);
}

/* Gói tập + hàng hoá từ piGym, đi cùng file nhập khách. Chạy đúng MỘT lần
   (cờ settings.pigym_catalog): tồn kho là con số của hôm chuyển, nhập lại
   sau khi đã bán vài hôm là đè mất số thật.

   Gói / món trùng tên với cái đã có thì sửa cái đó theo piGym (giá, số ngày),
   không tạo thêm. Gói mẫu dựng sẵn lúc cài app ("1 tháng", "Vé ngày"…) mà
   chưa bán lần nào thì ẩn đi — chỉ ẩn, vào Gói tập bật lại được. */
case 'pigym_catalog': {
  $u   = shRequireManager();
  $xem = (bool)inp('preview', true);
  $pdo = db();
  $da  = (string)($pdo->query("SELECT value FROM settings WHERE key = 'pigym_catalog'")->fetchColumn() ?: '');
  if ($da !== '') out(['ok' => true, 'done' => $da]);

  $goiDs = is_array(inp('packages')) ? inp('packages') : [];
  $monDs = is_array(inp('products')) ? inp('products') : [];
  $kq = ['done' => '', 'pk_add' => 0, 'pk_upd' => 0, 'pk_hide' => [], 'pr_add' => 0, 'pr_upd' => 0, 'packages' => [], 'products' => []];

  /* So tên lỏng: bỏ dấu, bỏ khoảng trắng và gạch — "Whey - 1 Ser" là "Whey 1 ser". */
  $khoa = function (string $t): string { return preg_replace('/[^a-z0-9]/', '', gKhongDau($t)); };
  $coGoi = [];
  foreach ($pdo->query('SELECT id, name FROM packages')->fetchAll() as $r) $coGoi[$khoa($r['name'])] = (int)$r['id'];
  $coMon = [];
  foreach ($pdo->query('SELECT id, name, stock FROM products')->fetchAll() as $r) $coMon[$khoa($r['name'])] = $r;

  if (!$xem) $pdo->beginTransaction();
  if (!$xem) {
    $nhomIns = $pdo->prepare('INSERT OR IGNORE INTO catalog_groups (kind, name, sort) VALUES (?,?,?)');
    $nhomSua = $pdo->prepare('UPDATE catalog_groups SET sort = ? WHERE kind = ? AND name = ?');
    foreach (array_values(array_unique(array_filter(array_map(function ($g) { return (string)($g['grp'] ?? ''); }, $goiDs)))) as $i => $n) {
      $nhomIns->execute(['goi', $n, $i + 1]); $nhomSua->execute([$i + 1, 'goi', $n]);
    }
    foreach (array_values(array_unique(array_map(function ($m) { return (string)($m['category'] ?? 'Khác'); }, $monDs))) as $n)
      $nhomIns->execute(['sp', $n, 50]);
  }

  $thu = 0;
  $tenPg = [];
  foreach ($goiDs as $g) {
    $ten  = trim((string)($g['name'] ?? ''));
    $kind = in_array($g['kind'] ?? '', ['baoluu', 'congngay'], true) ? $g['kind'] : 'goi';
    $days = max($kind === 'goi' ? 1 : 0, min(3660, (int)($g['days'] ?? 0)));
    $gia  = max(0, (int)($g['price'] ?? 0));
    $grp  = $kind === 'goi' ? trim((string)($g['grp'] ?? '')) : '';
    if ($ten === '') continue;
    $kd = $khoa($ten);
    $tenPg[$kd] = true;
    $id = $coGoi[$kd] ?? 0;
    $kq[$id ? 'pk_upd' : 'pk_add']++;
    $kq['packages'][] = ['name' => $ten, 'kind' => $kind, 'days' => $days, 'price' => $gia, 'grp' => $grp, 'new' => !$id];
    $thu++;
    if ($xem) continue;
    if ($id) $pdo->prepare('UPDATE packages SET name = ?, kind = ?, days = ?, days_text = \'\', price = ?, grp = ?, sort = ?, active = 1 WHERE id = ?')
                 ->execute([$ten, $kind, $days, $gia, $grp, $thu + ($kind === 'goi' ? 0 : 100), $id]);
    else {
      $pdo->prepare('INSERT INTO packages (name, kind, days, price, sort, grp) VALUES (?,?,?,?,?,?)')
          ->execute([$ten, $kind, $days, $gia, $thu + ($kind === 'goi' ? 0 : 100), $grp]);
      $id = (int)$pdo->lastInsertId();
    }
    /* Lịch sử nhập từ piGym trước đó chưa trỏ được vào gói nào — giờ trỏ. */
    $pdo->prepare("UPDATE memberships SET package_id = ? WHERE package_id IS NULL AND method = 'import' AND package_name = ?")
        ->execute([$id, $ten]);
  }
  if ($goiDs) {
    $mau = ['Vé ngày', '1 tháng', '1 tháng · HSSV', '3 tháng', '3 tháng · HSSV', 'Bảo lưu', 'Cộng dồn', 'Tặng buổi tập'];
    foreach ($pdo->query('SELECT p.id, p.name, (SELECT COUNT(*) FROM memberships m WHERE m.package_id = p.id) n
                            FROM packages p WHERE p.active = 1')->fetchAll() as $r) {
      if (!in_array($r['name'], $mau, true) || (int)$r['n'] > 0 || isset($tenPg[$khoa($r['name'])])) continue;
      $kq['pk_hide'][] = $r['name'];
      if (!$xem) $pdo->prepare('UPDATE packages SET active = 0 WHERE id = ?')->execute([(int)$r['id']]);
    }
  }

  foreach ($monDs as $m) {
    $ten = trim((string)($m['name'] ?? ''));
    $cat = trim((string)($m['category'] ?? '')) ?: 'Khác';
    $gia = max(0, (int)($m['price'] ?? 0));
    $ton = (int)($m['stock'] ?? 0);
    if ($ten === '') continue;
    $cu = $coMon[$khoa($ten)] ?? null;
    $kq[$cu ? 'pr_upd' : 'pr_add']++;
    $kq['products'][] = ['name' => $ten, 'category' => $cat, 'price' => $gia, 'stock' => $ton, 'new' => !$cu,
                         'old_stock' => $cu ? (int)$cu['stock'] : null];
    if ($xem) continue;
    /* Hết hàng thì khỏi bắt đếm mỗi lần giao ca; nhập hàng về thì bật lại ở màn Hàng hoá. */
    if ($cu) {
      $id = (int)$cu['id'];
      $pdo->prepare('UPDATE products SET price = ?, stock = ?, active = 1 WHERE id = ?')->execute([$gia, $ton, $id]);
      $lech = $ton - (int)$cu['stock'];
    } else {
      $st = $pdo->prepare('SELECT COALESCE(MAX(sort),0) + 1 FROM products WHERE category = ?');
      $st->execute([$cat]);
      $pdo->prepare('INSERT INTO products (name, category, price, stock, count_shift, sort, created_at) VALUES (?,?,?,?,?,?,?)')
          ->execute([$ten, $cat, $gia, $ton, $ton > 0 ? 1 : 0, (int)$st->fetchColumn(), time()]);
      $id = (int)$pdo->lastInsertId();
      $lech = $ton;
    }
    if ($lech !== 0)
      $pdo->prepare("INSERT INTO stock_moves (product_id, kind, qty, note, employee_id, created_at) VALUES (?,'kiem',?,?,?,?)")
          ->execute([$id, $lech, 'tồn kho chuyển từ piGym', (int)$u['id'], time()]);
  }

  if (!$xem) {
    $pdo->prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pigym_catalog', ?)")->execute([shToday()]);
    $pdo->commit();
    gNhom('goi'); gNhom('sp');
    shAudit((int)$u['id'], 'pigym_catalog', "gói +{$kq['pk_add']} sửa {$kq['pk_upd']} ẩn " . count($kq['pk_hide'])
                                           . ", hàng +{$kq['pr_add']} sửa {$kq['pr_upd']}");
  }
  out(['ok' => true, 'saved' => !$xem] + $kq);
}

/* Dán danh sách hội viên cũ từ Excel / Google Sheet. preview = true thì
   chỉ đọc thử và trả lại cho xem, chưa ghi gì — dán nhầm cột mà ghi luôn
   thì dọn ba trăm hồ sơ hỏng còn mệt hơn gõ tay. */
case 'member_import': {
  $u     = shRequireManager();
  $lines = preg_split('/\r\n|\r|\n/', (string)inp('text', ''));
  $xem   = (bool)inp('preview', true);
  $rows  = [];
  foreach ($lines as $l) {
    if (trim($l) === '') continue;
    $r = gDocDong($l);
    /* Dòng tiêu đề của sheet ("Họ tên, SĐT, Ngày hết hạn") — không có số,
       không có ngày, chỉ có chữ: bỏ qua. */
    if ($r['phone'] === '' && $r['end_date'] === '' && preg_match('/t[eê]n|h[oọ]/iu', $r['name'])) continue;
    $rows[] = $r;
  }
  if (count($rows) > 3000) out(['ok' => false, 'error' => 'Nhiều quá — chia ra mỗi lần dưới 3000 dòng.'], 400);

  $timSo = db()->prepare('SELECT id, end_date FROM members WHERE phone = ? AND phone <> \'\'');
  $timTen= db()->prepare('SELECT id, end_date FROM members WHERE name_kd = ? AND phone = \'\'');
  $them = 0; $capNhat = 0; $bo = 0;
  if (!$xem) db()->beginTransaction();
  foreach ($rows as &$r) {
    if ($r['error'] !== '') { $bo++; continue; }
    $kd = gKhongDau($r['name']);
    $cu = null;
    if ($r['phone'] !== '') { $timSo->execute([$r['phone']]); $cu = $timSo->fetch() ?: null; }
    else { $timTen->execute([$kd]); $cu = $timTen->fetch() ?: null; }
    $r['exists'] = (bool)$cu;
    if ($cu && ($r['end_date'] === '' || $r['end_date'] <= $cu['end_date'])) {
      $r['error'] = 'đã có, không mới hơn'; $bo++; continue;
    }
    if ($xem) { $cu ? $capNhat++ : $them++; continue; }

    if ($cu) { $mid = (int)$cu['id']; $capNhat++; }
    else {
      db()->prepare('INSERT INTO members (name, name_kd, phone, fp_code, created_by, created_at) VALUES (?,?,?,?,?,?)')
          ->execute([$r['name'], $kd, $r['phone'], $r['fp_code'], (int)$u['id'], time()]);
      $mid = (int)db()->lastInsertId();
      $them++;
    }
    /* close_id = 0: tiền gói này đã thu từ hồi còn dùng sổ, không được
       chui vào két của ca đang mở. */
    if ($r['end_date'] !== '') {
      db()->prepare("INSERT INTO memberships (member_id, package_name, start_date, end_date, price, method,
                       employee_id, close_id, note, created_at) VALUES (?,?,'',?,0,'import',?,0,?,?)")
          ->execute([$mid, $r['package'] !== '' ? $r['package'] : 'Từ danh sách cũ', $r['end_date'],
                     (int)$u['id'], 'nhập từ danh sách cũ', time()]);
      gMemberRefresh($mid);
    }
  }
  unset($r);
  if (!$xem) {
    db()->commit();
    shAudit((int)$u['id'], 'member_import', "thêm $them, cập nhật $capNhat, bỏ $bo");
  }
  out(['ok' => true, 'rows' => array_slice($rows, 0, 300), 'total' => count($rows),
       'add' => $them, 'update' => $capNhat, 'skip' => $bo, 'saved' => !$xem]);
}

/* ===== hàng hoá ===== */

case 'products': {
  $u  = shRequireUser();
  $ql = gLaQuanLy($u);
  $nhom = gNhom('sp');
  $rows = db()->query('SELECT * FROM products ' . ($ql && inp('all') ? '' : 'WHERE active = 1 '))->fetchAll();
  foreach ($rows as &$r) {
    foreach (['id', 'price', 'cost', 'stock', 'sort', 'active', 'sell', 'count_shift'] as $k) $r[$k] = (int)$r[$k];
    if (!$ql) unset($r['cost']);
  }
  unset($r);
  out(['ok' => true, 'rows' => gXepTheoNhom($rows, $nhom, 'category'), 'groups' => $nhom]);
}

case 'product_save': {
  $u    = shRequireManager();
  $id   = (int)inp('id', 0);
  $name = trim((string)inp('name', ''));
  $cat  = trim((string)inp('category', '')) ?: 'Khác';
  $price= max(0, (int)inp('price', 0));
  $cost = max(0, (int)inp('cost', 0));
  if ($name === '') out(['ok' => false, 'error' => 'Chưa đặt tên món.'], 400);
  $ban = (int)(bool)inp('sell', 1);
  $dem = (int)(bool)inp('count_shift', 1);
  if ($id > 0) {
    db()->prepare('UPDATE products SET name = ?, category = ?, price = ?, cost = ?, active = ?, sell = ?, count_shift = ? WHERE id = ?')
        ->execute([$name, $cat, $price, $cost, (int)(bool)inp('active', 1), $ban, $dem, $id]);
  } else {
    /* Món mới đứng cuối mục của nó. */
    $st = db()->prepare('SELECT COALESCE(MAX(sort),0) + 1 FROM products WHERE category = ?');
    $st->execute([$cat]);
    db()->prepare('INSERT INTO products (name, category, price, cost, stock, sell, count_shift, sort, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        ->execute([$name, $cat, $price, $cost, (int)inp('stock', 0), $ban, $dem, (int)$st->fetchColumn(), time()]);
    $id = (int)db()->lastInsertId();
  }
  gNhom('sp');
  shAudit((int)$u['id'], 'product_save', "#$id $name $price");
  out(['ok' => true, 'id' => $id]);
}

/* ===== mục lớn ===== */

/* Thêm mục, hoặc đổi tên mục. Đổi tên thì đổi luôn chữ ở mọi món / gói
   trong mục, cùng một lượt ghi — không thì món cũ mang tên mục cũ, tự mọc
   lại thành một mục nữa. */
case 'group_save': {
  $u    = shRequireManager();
  $id   = (int)inp('id', 0);
  $kind = inp('kind') === 'goi' ? 'goi' : 'sp';
  $name = trim((string)inp('name', ''));
  if ($name === '') out(['ok' => false, 'error' => 'Chưa đặt tên mục.'], 400);
  if (mb_strlen($name) > 40) out(['ok' => false, 'error' => 'Tên mục dài quá.'], 400);
  $pdo = db();
  $st = $pdo->prepare('SELECT id FROM catalog_groups WHERE kind = ? AND name = ? AND id <> ?');
  $st->execute([$kind, $name, $id]);
  if ($st->fetch()) out(['ok' => false, 'error' => 'Đã có mục "' . $name . '".'], 409);

  if ($id > 0) {
    $st = $pdo->prepare('SELECT * FROM catalog_groups WHERE id = ?');
    $st->execute([$id]);
    $g = $st->fetch();
    if (!$g) out(['ok' => false, 'error' => 'Không tìm thấy mục này.'], 404);
    $kind = $g['kind'];
    $pdo->beginTransaction();
    $pdo->prepare('UPDATE catalog_groups SET name = ? WHERE id = ?')->execute([$name, $id]);
    if ($kind === 'sp') $pdo->prepare('UPDATE products SET category = ? WHERE category = ?')->execute([$name, $g['name']]);
    else $pdo->prepare("UPDATE packages SET grp = ? WHERE kind = 'goi' AND grp = ?")->execute([$name, $g['name']]);
    $pdo->commit();
    shAudit((int)$u['id'], 'group_rename', "$kind {$g['name']} → $name");
  } else {
    $st = $pdo->prepare('SELECT COALESCE(MAX(sort),0) + 1 FROM catalog_groups WHERE kind = ?');
    $st->execute([$kind]);
    $pdo->prepare('INSERT INTO catalog_groups (kind, name, sort) VALUES (?,?,?)')->execute([$kind, $name, (int)$st->fetchColumn()]);
    $id = (int)$pdo->lastInsertId();
    shAudit((int)$u['id'], 'group_new', "$kind $name");
  }
  out(['ok' => true, 'id' => $id]);
}

/* Xoá mục kèm mọi món / gói trong mục (kể cả cái đã ẩn). Máy đã hỏi lại
   chủ "xoá cả N món?" trước khi gửi. */
case 'group_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT * FROM catalog_groups WHERE id = ?');
  $st->execute([$id]);
  $g = $st->fetch();
  if (!$g) out(['ok' => false, 'error' => 'Không tìm thấy mục này.'], 404);
  $st = db()->prepare($g['kind'] === 'sp' ? 'SELECT COUNT(*) FROM products WHERE category = ?'
                                          : "SELECT COUNT(*) FROM packages WHERE kind = 'goi' AND grp = ?");
  $st->execute([$g['name']]);
  $n = (int)$st->fetchColumn();
  /* Máy gửi kèm số món nó đã hỏi lại chủ. Lệch (vừa có người thêm món vào
     mục) thì không xoá — chủ chỉ đồng ý xoá đúng những gì đã thấy. */
  if ($n > 0 && (int)inp('count', -1) !== $n)
    out(['ok' => false, 'error' => "Mục \"{$g['name']}\" có $n " . ($g['kind'] === 'sp' ? 'món' : 'gói') . ' (kể cả cái đã ẩn) — tải lại rồi xoá.'], 409);
  $pdo = db();
  $pdo->beginTransaction();
  $st = $pdo->prepare($g['kind'] === 'sp' ? 'SELECT id FROM products WHERE category = ?'
                                          : "SELECT id FROM packages WHERE kind = 'goi' AND grp = ?");
  $st->execute([$g['name']]);
  foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $x) $g['kind'] === 'sp' ? gXoaMon((int)$x) : gXoaGoi((int)$x);
  $pdo->prepare('DELETE FROM catalog_groups WHERE id = ?')->execute([$id]);
  $pdo->commit();
  shAudit((int)$u['id'], 'group_del', "{$g['kind']} {$g['name']} · xoá kèm $n");
  out(['ok' => true, 'deleted' => $n]);
}

case 'product_del': {
  $u  = shRequireManager();
  $st = db()->prepare('SELECT name FROM products WHERE id = ?');
  $st->execute([(int)inp('id', 0)]);
  $ten = $st->fetchColumn();
  if ($ten === false) out(['ok' => false, 'error' => 'Không tìm thấy món này.'], 404);
  db()->beginTransaction();
  gXoaMon((int)inp('id', 0));
  db()->commit();
  shAudit((int)$u['id'], 'product_del', (string)$ten);
  out(['ok' => true]);
}

case 'package_del': {
  $u  = shRequireManager();
  $st = db()->prepare('SELECT name FROM packages WHERE id = ?');
  $st->execute([(int)inp('id', 0)]);
  $ten = $st->fetchColumn();
  if ($ten === false) out(['ok' => false, 'error' => 'Không tìm thấy gói này.'], 404);
  db()->beginTransaction();
  gXoaGoi((int)inp('id', 0));
  db()->commit();
  shAudit((int)$u['id'], 'package_del', (string)$ten);
  out(['ok' => true]);
}

/* Lưu thứ tự sau khi kéo thả: thứ tự các mục, thứ tự món trong từng mục,
   và mục mới của món bị kéo sang mục khác. Gửi cả bảng một lượt — kéo một
   món là thứ tự của cả mục đổi theo. */
case 'catalog_order': {
  $u    = shRequireManager();
  $kind = inp('kind') === 'goi' ? 'goi' : 'sp';
  $ds   = inp('groups');
  if (!is_array($ds)) out(['ok' => false, 'error' => 'Thiếu thứ tự.'], 400);
  $pdo = db();
  $ten = [];
  foreach ($pdo->query('SELECT id, name FROM catalog_groups WHERE kind = ' . $pdo->quote($kind))->fetchAll() as $r)
    $ten[(int)$r['id']] = $r['name'];

  $pdo->beginTransaction();
  $nhom = $pdo->prepare('UPDATE catalog_groups SET sort = ? WHERE id = ?');
  $mon  = $kind === 'sp' ? $pdo->prepare('UPDATE products SET sort = ?, category = ? WHERE id = ?')
                         : $pdo->prepare("UPDATE packages SET sort = ?, grp = ? WHERE id = ? AND kind = 'goi'");
  foreach (array_values($ds) as $i => $g) {
    $gid = (int)($g['id'] ?? 0);
    if (!isset($ten[$gid])) continue;
    $nhom->execute([$i + 1, $gid]);
    foreach (array_values(is_array($g['items'] ?? null) ? $g['items'] : []) as $j => $mid)
      $mon->execute([$j + 1, $ten[$gid], (int)$mid]);
  }
  /* Dịch vụ cộng thêm không có mục, chỉ có thứ tự. Để sau gói tập (100+). */
  if ($kind === 'goi' && is_array(inp('services'))) {
    $dv = $pdo->prepare("UPDATE packages SET sort = ? WHERE id = ? AND kind <> 'goi'");
    foreach (array_values(inp('services')) as $j => $mid) $dv->execute([101 + $j, (int)$mid]);
  }
  $pdo->commit();
  shAudit((int)$u['id'], 'catalog_order', $kind);
  out(['ok' => true]);
}

/* nhap: cộng thêm số hàng vừa về. kiem: đếm thực tế trên kệ được bao
   nhiêu thì đặt đúng bấy nhiêu, ghi lại chênh lệch để biết hao hụt. */
case 'stock_add': {
  $u    = shRequireManager();
  gMoLuot();
  $id   = (int)inp('product_id', 0);
  $qty  = (int)inp('qty', 0);
  $kind = inp('kind') === 'kiem' ? 'kiem' : 'nhap';
  $st = db()->prepare('SELECT * FROM products WHERE id = ?');
  $st->execute([$id]);
  $p = $st->fetch();
  if (!$p) out(['ok' => false, 'error' => 'Không tìm thấy món này.'], 404);
  if ($kind === 'nhap' && $qty <= 0) out(['ok' => false, 'error' => 'Số lượng nhập phải lớn hơn 0.'], 400);
  if ($kind === 'kiem' && $qty < 0)  out(['ok' => false, 'error' => 'Số đếm được không âm.'], 400);

  $lech = $kind === 'nhap' ? $qty : $qty - (int)$p['stock'];
  db()->prepare('UPDATE products SET stock = stock + ? WHERE id = ?')->execute([$lech, $id]);
  db()->prepare('INSERT INTO stock_moves (product_id, kind, qty, note, employee_id, created_at) VALUES (?,?,?,?,?,?)')
      ->execute([$id, $kind, $lech, trim((string)inp('note', '')), (int)$u['id'], time()]);
  shAudit((int)$u['id'], 'stock_' . $kind, "#$id {$p['name']} $lech");
  gXongLuot(['ok' => true, 'stock' => (int)$p['stock'] + $lech, 'diff' => $lech]);
}

/* ===== quầy ===== */

/* Giá lấy ở máy chủ, không nhận giá từ máy bán gửi lên. Hết hàng trên máy
   vẫn cho bán: số tồn có thể sai, khách thì đang cầm chai nước trên tay. */
case 'sale_add': {
  $u     = shRequireUser();
  gMoLuot();
  gPhaiNhanCa($u);
  $items = inp('items');
  if (!is_array($items) || !$items) out(['ok' => false, 'error' => 'Chưa chọn món nào.'], 400);

  /* Không thu tiền: phòng tóc / phòng tập lấy dùng, tặng khách. Hàng trừ
     kho, két không đổi, ghi rõ ai lấy — thay cho cách cũ là bán như thường
     rồi ghi một khoản "Chi" cho két khớp (sổ chi phồng lên theo). */
  $mien = inp('method') === 'free';
  $choAi = $mien ? mb_substr(trim((string)inp('free_to', '')), 0, 60) : '';
  if ($mien && $choAi === '') out(['ok' => false, 'error' => 'Chọn ai lấy hàng (phòng tóc, phòng tập…).'], 400);

  $lay  = db()->prepare('SELECT * FROM products WHERE id = ? AND active = 1');
  $dong = []; $tong = 0;
  foreach ($items as $it) {
    $qty = (int)($it['qty'] ?? 0);
    if ($qty < 1 || $qty > 999) out(['ok' => false, 'error' => 'Số lượng không hợp lệ.'], 400);
    $lay->execute([(int)($it['id'] ?? 0)]);
    $p = $lay->fetch();
    if (!$p || !(int)$p['sell']) out(['ok' => false, 'error' => 'Có món đã bị ẩn hoặc không bán — tải lại quầy.'], 409);
    if ((int)$p['price'] <= 0 && !$mien) out(['ok' => false, 'error' => '"' . $p['name'] . '" chưa có giá bán.'], 400);
    $dong[] = [$p, $qty];
    $tong  += (int)$p['price'] * $qty;
  }
  if (inp('expect') !== null && !$mien && (int)inp('expect') !== $tong) gGiaDoi('Đơn này', $tong);

  /* Ghi nợ: chỉ khách chủ đã bật "cho ghi nợ", và không quá hạn mức.
     Chủ / quản lý thì ghi nợ được cho bất kỳ ai. */
  $cach = $mien ? 'free' : (inp('method') === 'debt' ? 'debt' : gPhuongThuc(inp('method')));
  $giaTri = $tong;
  if ($mien) $tong = 0;
  $khach = null;
  if ($cach === 'debt') {
    $st = db()->prepare('SELECT * FROM members WHERE id = ?');
    $st->execute([(int)inp('member_id', 0)]);
    $khach = $st->fetch();
    if (!$khach) out(['ok' => false, 'error' => 'Chọn khách ghi nợ.'], 400);
    if (!gLaQuanLy($u)) {
      if (!(int)$khach['debt_ok'])
        out(['ok' => false, 'error' => $khach['name'] . ' chưa được chủ cho ghi nợ.'], 403);
      $no = gNo((int)$khach['id']);
      if ((int)$khach['debt_limit'] > 0 && $no + $tong > (int)$khach['debt_limit'])
        out(['ok' => false, 'error' => $khach['name'] . ' đang nợ ' . number_format($no, 0, ',', '.') . 'đ, hạn mức '
              . number_format((int)$khach['debt_limit'], 0, ',', '.') . 'đ — ghi thêm ' . number_format($tong, 0, ',', '.')
              . 'đ là quá. Thu bớt nợ trước, hoặc nhờ chủ nâng hạn mức.'], 409);
    }
  }

  $pdo = db();
  $pdo->prepare('INSERT INTO sales (employee_id, total, method, member_id, note, free_to, created_at) VALUES (?,?,?,?,?,?,?)')
      ->execute([(int)$u['id'], $tong, $cach, $khach ? (int)$khach['id'] : null, trim((string)inp('note', '')), $choAi, time()]);
  $sid = (int)$pdo->lastInsertId();
  $ins = $pdo->prepare('INSERT INTO sale_items (sale_id, product_id, name, price, cost, qty) VALUES (?,?,?,?,?,?)');
  $tru = $pdo->prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
  foreach ($dong as [$p, $qty]) {
    $ins->execute([$sid, (int)$p['id'], $p['name'], (int)$p['price'], (int)$p['cost'], $qty]);
    $tru->execute([$qty, (int)$p['id']]);
  }
  if ($khach) shAudit((int)$u['id'], 'sale_debt', "#$sid {$khach['name']} $tong");
  if ($mien)  shAudit((int)$u['id'], 'sale_free', "#$sid $choAi trị giá $giaTri");
  gXongLuot(['ok' => true, 'id' => $sid, 'total' => $tong, 'value' => $giaTri, 'free_to' => $choAi, 'debt' => $khach ? gNo((int)$khach['id']) : null,
       'member' => $khach ? $khach['name'] : null]);
}

/* Huỷ đơn bán hàng / khoản khách trả nợ: chỉ chủ / quản lý. Máy quầy bán
   xong tự huỷ đơn là tiền ra khỏi két mà không ai biết. Bấm nhầm thì báo
   quản lý huỷ. */
case 'sale_del': {
  $u  = shRequireUser();
  if (!gLaQuanLy($u)) out(['ok' => false, 'error' => 'Huỷ đơn bán hàng cần quản lý — bấm nhầm thì báo quản lý huỷ.'], 403);
  $id = (int)inp('id', 0);
  db()->beginTransaction();      // khách đang trả nợ đúng đơn này thì đợi, không thì nợ thành số âm
  $st = db()->prepare('SELECT * FROM sales WHERE id = ?');
  $st->execute([$id]);
  $s = $st->fetch();
  if (!$s) out(['ok' => false, 'error' => 'Không tìm thấy đơn này.'], 404);
  gDungDong($s);
  gDuocXoa($u, $s['close_id'] === null ? null : (int)$s['close_id'], $s['employee_id']);
  if ($s['method'] === 'debt' && ($loi = gNoAm($s)) !== '') out(['ok' => false, 'error' => $loi], 409);

  $pdo = db();
  /* Trả hàng về kho — đơn bấm nhầm thì chai nước vẫn nằm trên kệ. */
  $st = $pdo->prepare('SELECT product_id, qty FROM sale_items WHERE sale_id = ?');
  $st->execute([$id]);
  foreach ($st->fetchAll() as $r) gKhoTra($r['product_id'], (int)$r['qty'], (int)$s['created_at']);
  $pdo->prepare('DELETE FROM sales WHERE id = ?')->execute([$id]);
  $pdo->commit();
  shAudit((int)$u['id'], 'sale_del', "#$id {$s['total']}");
  out(['ok' => true]);
}

/* Bấm nhầm tiền mặt ↔ chuyển khoản lúc bán hàng / thu nợ: đổi lại ngay trong
   ca. Chốt ca rồi thì thôi — tiền ca đó đã đếm và ký nhận. (Gói tập có lệnh
   riêng là membership_method.) */
case 'sale_method': {
  $u  = shRequireUser();
  $k  = (string)inp('kind', 'sale');
  $b  = in_array($k, ['sale', 'debtpay'], true) ? gNhamBang($k) : null;
  $id = (int)inp('id', 0);
  $pt = (string)inp('method', '');
  if (!$b || !in_array($pt, ['cash', 'transfer'], true)) out(['ok' => false, 'error' => 'Chỉ đổi giữa tiền mặt và chuyển khoản.'], 400);
  $st = db()->prepare("SELECT * FROM {$b[0]} WHERE id = ?");
  $st->execute([$id]);
  $r = $st->fetch(); $st->closeCursor();
  if (!$r) out(['ok' => false, 'error' => 'Khoản này không còn — có thể đã huỷ rồi.'], 404);
  gDungDong($r);
  if (!in_array($r['method'], ['cash', 'transfer'], true)) out(['ok' => false, 'error' => 'Khoản này không thu tiền ở quầy — không có gì để đổi.'], 400);
  $st = db()->prepare("UPDATE {$b[0]} SET method = ? WHERE id = ? AND close_id IS NULL");
  $st->execute([$pt, $id]);
  if (!$st->rowCount()) out(['ok' => false, 'code' => 'closed', 'error' => 'Khoản này đã chốt ca rồi, không đổi được nữa.'], 403);
  if ($r['method'] !== $pt) shAudit((int)$u['id'], 'sale_method', "$k #$id {$r[$b[1]]}: {$r['method']} → $pt");
  out(['ok' => true]);
}

/* Quầy báo nhầm một khoản của ca đang mở: đơn hàng, gói tập, khách trả nợ. */
case 'void_add': {
  $u  = shRequireUser();
  $k  = (string)inp('kind', '');
  $b  = gNhamBang($k);
  $id = (int)inp('id', 0);
  $ly = mb_substr(trim((string)inp('reason', '')), 0, 200);
  if (!$b) out(['ok' => false, 'error' => 'Khoản này không báo nhầm được.'], 400);
  if ($ly === '') out(['ok' => false, 'error' => 'Ghi vì sao nhầm để quản lý biết.'], 400);
  $pdo = db();
  $pdo->exec('BEGIN IMMEDIATE');
  try {
    $st = $pdo->prepare("SELECT * FROM {$b[0]} WHERE id = ?");
    $st->execute([$id]);
    $r = $st->fetch();
    if (!$r || $r['close_id'] !== null) {
      $pdo->exec('ROLLBACK');
      out(['ok' => false, 'error' => $r ? 'Khoản này đã chốt ca rồi — nhờ quản lý xử lý.' : 'Khoản này không còn — có thể đã huỷ rồi.'], $r ? 403 : 404);
    }
    if (inp('at') !== null && (int)inp('at') !== (int)$r['created_at']) { $pdo->exec('ROLLBACK'); gDungDong($r); }
    if ($k === 'sale' && $r['method'] === 'debt' && ($loi = gNoAm($r)) !== '') { $pdo->exec('ROLLBACK'); out(['ok' => false, 'error' => $loi], 409); }
    $vid = gNhamCat($k, $r, $ly, $u);
    $pdo->exec('COMMIT');
  } catch (Throwable $e) {
    try { $pdo->exec('ROLLBACK'); } catch (Throwable $e2) {}
    throw $e;
  }
  shAudit((int)$u['id'], 'void_add', "$k#$id {$r[$b[1]]} — $ly");
  out(['ok' => true, 'id' => $vid]);
}

/* Quản lý xem khoản báo nhầm: ok = 1 đồng ý huỷ; ok = 0 không đúng, trả
   khoản về đúng ca cũ. Quầy chỉ "lấy lại" (undo) được khoản mình vừa báo,
   khi ca đó chưa chốt và quản lý chưa xem. */
case 'void_decide': {
  $u    = shRequireUser();
  $lui  = (bool)inp('undo');
  if (!$lui && !gLaQuanLy($u)) out(['ok' => false, 'error' => 'Duyệt khoản báo nhầm cần quản lý.'], 403);
  $duyet = !$lui && (bool)inp('ok');
  $pdo = db();
  $pdo->exec('BEGIN IMMEDIATE');
  try {
    $st = $pdo->prepare('SELECT * FROM void_requests WHERE id = ?');
    $st->execute([(int)inp('id', 0)]);
    $v = $st->fetch();
    $loi = !$v ? 'Không tìm thấy khoản này.' : ($v['status'] !== 'pending' ? 'Khoản này đã xử lý rồi — tải lại trang.'
         : ($lui && !gLaQuanLy($u) && $v['close_id'] !== null ? 'Ca đó đã chốt — nhờ quản lý.' : ''));
    if ($loi === '' && !$duyet) $loi = gNhamTra($v);
    if ($loi !== '') { $pdo->exec('ROLLBACK'); out(['ok' => false, 'error' => $loi], 409); }
    $tt = $duyet ? 'ok' : ($lui ? 'undo' : 'back');
    $pdo->prepare('UPDATE void_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?')
        ->execute([$tt, (int)$u['id'], time(), (int)$v['id']]);
    $pdo->exec('COMMIT');
  } catch (Throwable $e) {
    try { $pdo->exec('ROLLBACK'); } catch (Throwable $e2) {}
    throw $e;
  }
  shAudit((int)$u['id'], 'void_' . $tt, "#{$v['id']} {$v['what']} {$v['amount']}");
  out(['ok' => true, 'status' => $tt]);
}

case 'expense_add': {
  $u      = shRequireUser();
  gMoLuot();
  gPhaiNhanCa($u);
  $thu    = inp('kind') === 'thu';
  $amount = (int)inp('amount', 0);
  $reason = trim((string)inp('reason', ''));
  if ($amount <= 0) out(['ok' => false, 'error' => $thu ? 'Chưa nhập số tiền thu vào.' : 'Chưa nhập số tiền chi.'], 400);
  if ($amount > 100000000) out(['ok' => false, 'error' => 'Số tiền lớn quá — kiểm lại.'], 400);
  if ($reason === '') out(['ok' => false, 'error' => $thu ? 'Ghi tiền này ở đâu ra — ai đưa, vì sao.' : 'Ghi lý do chi — mua gì, cho ai.'], 400);
  /* Không ai chi được nhiều hơn số tiền đang có trong két: gần như luôn là gõ
     dư số 0, và két thành số âm thì tới lúc chốt ca mới lòi ra. */
  if (!$thu && $amount > ($co = (int)gDrawer()['expected_cash']))
    out(['ok' => false, 'error' => 'Két chỉ có ' . number_format(max(0, $co), 0, ',', '.') . 'đ, không đủ chi '
         . number_format($amount, 0, ',', '.') . 'đ — xem lại số tiền.'], 400);
  db()->prepare('INSERT INTO expenses (employee_id, amount, reason, kind, created_at) VALUES (?,?,?,?,?)')
      ->execute([(int)$u['id'], $amount, mb_substr($reason, 0, 200), $thu ? 'thu' : 'chi', time()]);
  shAudit((int)$u['id'], $thu ? 'income_add' : 'expense_add', "$amount $reason");
  gXongLuot(['ok' => true]);
}

/* Chủ / quản lý chỉnh tiền đầu ca từ xa. Gõ số tiền đầu ca ĐÚNG (số thật
   đang nằm trong két lúc đầu ca), máy ghi khoản chênh thành một dòng "chỉnh
   tiền đầu ca" trong két — không sửa biên bản chốt cũ, vì biên bản phải giữ
   đúng thứ người đếm hôm đó đã thấy. Người nhận ca sau đếm vào là khớp. */
case 'cash_adjust': {
  $u    = shRequireManager();
  $moi  = (int)inp('amount', -1);
  $note = trim((string)inp('reason', ''));
  if ($moi < 0 || $moi > 100000000) out(['ok' => false, 'error' => 'Số tiền đầu ca không hợp lệ.'], 400);
  $pdo = db();
  $pdo->exec('BEGIN IMMEDIATE');
  try {
    $d  = gDrawer();
    /* Đã có người nhận ca thì số đầu ca là số họ ĐẾM ĐƯỢC, nên phải kể cả
       khoản lệch lúc nhận. Quên khoản đó thì chỉnh một lần là lệch hai lần. */
    $cu = $d['opening_cash'] + $d['adjust_cash'] + $d['open_adjust'];
    if (inp('from') !== null && (int)inp('from') !== $cu) {
      $pdo->exec('ROLLBACK');
      out(['ok' => false, 'code' => 'changed', 'error' => 'Tiền đầu ca vừa đổi thành '
           . number_format($cu, 0, ',', '.') . 'đ — xem lại rồi chỉnh.'], 409);
    }
    $lech = $moi - $cu;
    if ($lech === 0) { $pdo->exec('ROLLBACK'); out(['ok' => false, 'error' => 'Số này đúng bằng tiền đầu ca hiện tại rồi.'], 400); }
    $ly = number_format($cu, 0, ',', '.') . 'đ → ' . number_format($moi, 0, ',', '.') . 'đ' . ($note !== '' ? ' · ' . mb_substr($note, 0, 150) : '');
    $pdo->prepare("INSERT INTO expenses (employee_id, amount, reason, kind, created_at) VALUES (?,?,?,'dc',?)")
        ->execute([(int)$u['id'], $lech, $ly, time()]);
    $pdo->exec('COMMIT');
  } catch (Throwable $e) {
    try { $pdo->exec('ROLLBACK'); } catch (Throwable $e2) {}
    throw $e;
  }
  shAudit((int)$u['id'], 'cash_adjust', $ly);
  out(['ok' => true, 'drawer' => gDrawer()]);
}

case 'expense_del': {
  $u  = shRequireUser();
  $id = (int)inp('id', 0);
  db()->beginTransaction();
  $st = db()->prepare('SELECT * FROM expenses WHERE id = ?');
  $st->execute([$id]);
  $x = $st->fetch();
  if (!$x) out(['ok' => false, 'error' => 'Không tìm thấy.'], 404);
  if ($x['kind'] === 'dc' && !gLaQuanLy($u)) out(['ok' => false, 'error' => 'Chỉ quản lý mới huỷ được khoản chỉnh tiền đầu ca.'], 403);
  gDungDong($x);
  /* Chỉnh xong rồi mới có người nhận ca: họ đã đếm két theo số đã chỉnh. Huỷ
     khoản chỉnh lúc này thì số "phải có" tụt đi trong khi tiền trong két vẫn
     nguyên — thành lệch giả. */
  if ($x['kind'] === 'dc' && $x['close_id'] === null) {
    $st = db()->prepare("SELECT 1 FROM shift_checks WHERE kind = 'open' AND close_id IS NULL AND at >= ? LIMIT 1");
    $st->execute([(int)$x['created_at']]);
    if ($st->fetchColumn())
      out(['ok' => false, 'error' => 'Sau khi chỉnh đã có người đếm két nhận ca — không huỷ khoản này được nữa. Số đầu ca còn sai thì bấm "Chỉnh tiền đầu ca" gõ lại số đúng.'], 409);
  }
  gDuocXoa($u, $x['close_id'] === null ? null : (int)$x['close_id'], $x['employee_id']);
  db()->prepare('DELETE FROM expenses WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'expense_del', "#$id {$x['kind']} {$x['amount']} {$x['reason']}");
  db()->commit();
  out(['ok' => true]);
}

case 'drawer': {
  $u = shRequireUser();
  $d = gDrawer();
  out(['ok' => true, 'drawer' => $d, 'items' => array_slice(gDrawerItems(null, $u), 0, 150),
       'voids' => gNhamDs("v.close_id IS NULL AND v.status <> 'undo'"), 'free_who' => gAiLay(),
       /* Bước đối chiếu piGym lúc chốt ca: tắt từ 30/11 (quán bỏ piGym, quét
          vân tay ngay trên web). Bật lại: settings pg_check = '1'. */
       'pg_check' => shSetting('pg_check', '0') === '1',
       'pigym' => shSetting('pg_check', '0') === '1' ? gGoiTrongCa((int)$d['opened_at']) : [],
       'count_items' => gDoCanDem(), 'shifts' => gCaList(), 'now' => time(),
       'on_duty' => gDangLam(), 'test_until' => gCheDoThu()]);
}

/* Nhận ca: người vào ca đếm két và đếm hàng, đối chiếu với thứ ca trước để
   lại. Không chặn bán hàng khi chưa nhận ca (khách đang đứng chờ), nhưng
   quầy nhắc to, và biên bản chốt ca ghi rõ có nhận ca hay không. */
case 'shift_open': {
  $u = shRequireUser();
  $counted = (int)inp('cash_counted', -1);
  if ($counted < 0) out(['ok' => false, 'error' => 'Chưa nhập số tiền đếm được trong két.'], 400);
  $sid = (int)inp('shift_id', 0);
  $dsCa = gCaList();
  $ca = null;
  foreach ($dsCa as $c) if ($c['id'] === $sid) $ca = $c;
  if ($dsCa && !$ca) out(['ok' => false, 'error' => 'Chọn ca đang nhận.'], 400);
  if ($ca && !$ca['can_open']) {
    $duoc = array_values(array_filter($dsCa, function ($c) { return $c['can_open']; }));
    out(['ok' => false, 'error' => 'Bây giờ là ' . date('H:i') . ' — '
         . ($duoc ? 'chỉ nhận được ca ' . $duoc[0]['name'] . '.' : 'chưa tới giờ nhận ca nào.')
         . ' Giờ ca: ' . gGioCa($dsCa) . ' (nhận sớm được 1 tiếng).'], 400);
  }
  $tenCa = $ca ? (string)$ca['name'] : '';

  /* Ai nhận ca. Máy tính ở quầy đăng nhập một tài khoản chung, còn nhân
     viên chấm công trên điện thoại — nên máy quầy gửi kèm người được chọn
     trong danh sách "đang trong ca". Người nhận ca PHẢI đang chấm công vào:
     nhờ vậy biết chắc ca này ai làm. Chủ / quản lý tự nhận cho mình thì
     không bắt chấm công. */
  $nguoi = (int)inp('employee_id', 0) ?: (int)$u['id'];
  $dangLam = array_column(gDangLam(), 'name', 'id');
  if (!isset($dangLam[$nguoi]) && !($nguoi === (int)$u['id'] && gLaQuanLy($u)))
    out(['ok' => false, 'code' => 'need_clock_in',
         'error' => $nguoi === (int)$u['id'] ? 'Chấm công vào ca trước rồi mới nhận ca.'
                  : 'Người này chưa chấm công vào ca — chấm công trên điện thoại trước đã.'], 409);

  $pdo = db();
  $pdo->exec('BEGIN IMMEDIATE');
  try {
    $d = gDrawer();
    if ($d['received']) {
      $pdo->exec('ROLLBACK');
      $r = $d['received'];
      out(['ok' => false, 'error' => ($r['shift_name'] === $tenCa
             ? $r['who'] . ' đã nhận ca ' . $r['shift_name'] . ' lúc ' . date('H:i', $r['at']) . ' rồi.'
             : 'Ca ' . $r['shift_name'] . ' (' . $r['who'] . ' nhận lúc ' . date('H:i', $r['at']) . ') chưa chốt. '
               . 'Chốt ca ' . $r['shift_name'] . ' trước rồi mới nhận ca ' . $tenCa . '.')], 409);
    }
    if (inp('expected_cash') !== null && (int)inp('expected_cash') !== $d['expected_cash']) {
      $pdo->exec('ROLLBACK');
      out(['ok' => false, 'code' => 'changed', 'drawer' => $d,
           'error' => 'Vừa có giao dịch mới — số trong két giờ phải là '
                    . number_format($d['expected_cash'], 0, ',', '.') . 'đ. Kiểm lại rồi nhận ca.'], 409);
    }
    $now = time();
    $pdo->prepare("INSERT INTO shift_checks (kind, work_date, shift_id, shift_name, employee_id, at, cash_expected, cash_counted, note)
                   VALUES ('open',?,?,?,?,?,?,?,?)")
        ->execute([shToday($now), $sid ?: null, $tenCa, $nguoi, $now, $d['expected_cash'], $counted,
                   trim((string)inp('note', ''))]);
    $cid  = (int)$pdo->lastInsertId();
    $lech = gGhiDem($cid, inp('items'), 'Nhận ca ' . $tenCa, $nguoi);
    $pdo->exec('COMMIT');
  } catch (Throwable $e) {
    try { $pdo->exec('ROLLBACK'); } catch (Throwable $e2) {}
    throw $e;
  }
  shAudit((int)$u['id'], 'shift_open', "#$cid $tenCa két {$d['expected_cash']} đếm $counted, lệch " . count($lech) . ' món');
  out(['ok' => true, 'kind' => 'open', 'shift_name' => $tenCa, 'expected_cash' => $d['expected_cash'],
       'counted_cash' => $counted, 'diff' => $counted - $d['expected_cash'], 'items' => $lech]);
}

/* Chốt ca: đếm két, ghi biên bản, gom mọi khoản chưa chốt vào biên bản đó.

   Làm trong BEGIN IMMEDIATE — khoá ghi cả cơ sở dữ liệu trong lúc chốt.
   Không khoá thì máy bên cạnh bán một chai nước đúng giữa lúc tính tổng
   và lúc gắn close_id: chai nước bị gom vào biên bản mà không có trong số
   tiền phải có, ca sau thì không thấy nó đâu. */
case 'drawer_close': {
  $u       = shRequireUser();
  $counted = (int)inp('counted_cash', -1);
  if ($counted < 0) out(['ok' => false, 'error' => 'Chưa nhập số tiền đếm được trong két.'], 400);
  /* Chốt ca thì để lại hết trong két: ca sáng giao hết cho ca chiều, ca
     chiều để lại hết cho quản lý rút cuối ngày (lệnh drawer_rut). */
  $handover = $counted;

  $sid = (int)inp('shift_id', 0);

  $pdo = db();
  $pdo->exec('BEGIN IMMEDIATE');
  try {
    $d = gDrawer();
    /* Đã có người nhận ca thì chốt đúng ca đã nhận — nhận ca Sáng mà chốt
       thành ca Chiều là biên bản hai ca lẫn vào nhau. */
    if ($d['received'] && $d['received']['shift_id']) $sid = $d['received']['shift_id'];
    /* Người chốt: người được chọn ở máy quầy, mặc định là người đang giữ ca. */
    $nguoi = (int)inp('employee_id', 0) ?: ($d['received'] ? $d['received']['employee_id'] : (int)$u['id']);
    $st = $pdo->prepare('SELECT 1 FROM employees WHERE id = ? AND active = 1');
    $st->execute([$nguoi]);
    if (!$st->fetchColumn()) $nguoi = (int)$u['id'];
    $st  = $pdo->prepare('SELECT name FROM shifts WHERE id = ?');
    $st->execute([$sid]);
    $tenCa = (string)($st->fetchColumn() ?: '');
    /* Người chốt đếm theo con số họ thấy trên màn hình. Trong lúc họ đếm
       mà có người bán thêm thì con số đó đã cũ — bắt họ nhìn lại, đừng
       chốt một khoản chênh lệch không có thật. */
    if (inp('expected_cash') !== null && (int)inp('expected_cash') !== $d['expected_cash']) {
      $pdo->exec('ROLLBACK');
      out(['ok' => false, 'code' => 'changed', 'drawer' => $d,
           'error' => 'Vừa có giao dịch mới trong lúc đếm — số phải có giờ là '
                    . number_format($d['expected_cash'], 0, ',', '.') . 'đ. Kiểm lại rồi chốt.'], 409);
    }
    $now = time();
    $pdo->prepare('INSERT INTO shift_closes (work_date, shift_id, shift_name, employee_id, opened_at, closed_at,
                     opening_cash, sales_cash, sales_transfer, member_cash, member_transfer, expense_cash,
                     expected_cash, counted_cash, diff, handover_cash, open_adjust, float_cash, mid, note,
                     debt_cash, debt_transfer, debt_sale, income_cash, adjust_cash)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        ->execute([shToday($now), $sid ?: null, $tenCa, $nguoi, $d['opened_at'], $now,
                   $d['opening_cash'], $d['sales_cash'], $d['sales_transfer'], $d['member_cash'],
                   $d['member_transfer'], $d['expense_cash'], $d['expected_cash'], $counted,
                   $counted - $d['expected_cash'], $handover, $d['open_adjust'], $d['float_cash'],
                   inp('mid') ? 1 : 0, trim((string)inp('note', '')),
                   $d['debt_cash'], $d['debt_transfer'], $d['debt_sale'], $d['income_cash'], $d['adjust_cash']]);
    $cid = (int)$pdo->lastInsertId();
    /* Đối chiếu piGym: gói nào lễ tân đã thấy bên piGym thì đánh dấu; số
       lượt piGym ghi trong ca để chủ so với số app ghi. */
    $dsPg = gGoiTrongCa((int)$d['opened_at']);
    $daThay = array_map('intval', is_array(inp('pg_ok')) ? inp('pg_ok') : []);
    $danh = $pdo->prepare('UPDATE memberships SET pg_ok = 1 WHERE id = ?');
    foreach ($dsPg as $r) if (in_array($r['id'], $daThay, true)) $danh->execute([$r['id']]);
    $pgSo = inp('pg_count');
    $pdo->prepare('UPDATE shift_closes SET pg_count = ?, pg_app = ? WHERE id = ?')
        ->execute([$pgSo === null || $pgSo === '' || !is_numeric($pgSo) ? -1 : max(0, (int)$pgSo), count($dsPg), $cid]);
    foreach (['sales', 'memberships', 'expenses', 'shift_checks', 'debt_payments', 'void_requests'] as $b)
      $pdo->exec("UPDATE $b SET close_id = $cid WHERE close_id IS NULL");
    /* Biên bản đếm hàng lúc chốt — gắn thẳng vào lần chốt này. */
    $pdo->prepare("INSERT INTO shift_checks (kind, close_id, work_date, shift_id, shift_name, employee_id, at,
                     cash_expected, cash_counted, note) VALUES ('close',?,?,?,?,?,?,?,?,?)")
        ->execute([$cid, shToday($now), $sid ?: null, $tenCa, $nguoi, $now, $d['expected_cash'], $counted,
                   trim((string)inp('note', ''))]);
    $lech = gGhiDem((int)$pdo->lastInsertId(), inp('items'), 'Chốt ca ' . $tenCa, $nguoi);
    $pdo->exec('COMMIT');
  } catch (Throwable $e) {
    try { $pdo->exec('ROLLBACK'); } catch (Throwable $e2) {}
    throw $e;
  }
  shAudit((int)$u['id'], 'drawer_close', "#$cid $tenCa phải có {$d['expected_cash']} đếm $counted");
  out(['ok' => true, 'id' => $cid, 'expected_cash' => $d['expected_cash'], 'counted_cash' => $counted,
       'diff' => $counted - $d['expected_cash'], 'handover_cash' => $handover,
       'transfer' => $d['transfer'], 'items' => $lech, 'kind' => 'close', 'shift_name' => $tenCa, 'mid' => inp('mid') ? 1 : 0]);
}

/* Rút két cuối ngày: nhân viên về hết, quản lý đếm lại két, rút tiền mang
   về, để lại một khoản tuỳ ý làm tiền mặc định cho sáng mai. Ghi thành một
   biên bản như chốt ca (rut = 1, không thuộc ca nào), để sáng mai người
   nhận ca sáng đếm đúng khoản để lại, và chủ xem lại được từng tối rút bao
   nhiêu. Khoản nào chưa chốt (quản lý bán sau giờ) cũng gom vào đây. */
case 'drawer_rut': {
  $u       = shRequireManager();
  $counted = (int)inp('counted_cash', -1);
  if ($counted < 0) out(['ok' => false, 'error' => 'Chưa nhập số tiền đếm được trong két.'], 400);
  $de = (int)inp('keep_cash', -1);
  if ($de < 0 || $de > $counted)
    out(['ok' => false, 'error' => 'Tiền để lại phải từ 0 tới số đếm được.'], 400);

  $pdo = db();
  $pdo->exec('BEGIN IMMEDIATE');
  try {
    $d = gDrawer();
    if ($d['received']) {
      $pdo->exec('ROLLBACK');
      out(['ok' => false, 'code' => 'received',
           'error' => 'Ca ' . $d['received']['shift_name'] . ' đang do ' . ($d['received']['who'] ?: '?')
                    . ' giữ — chốt ca xong rồi mới rút két.'], 409);
    }
    if (inp('expected_cash') !== null && (int)inp('expected_cash') !== $d['expected_cash']) {
      $pdo->exec('ROLLBACK');
      out(['ok' => false, 'code' => 'changed', 'drawer' => $d,
           'error' => 'Vừa có giao dịch mới trong lúc đếm — số phải có giờ là '
                    . number_format($d['expected_cash'], 0, ',', '.') . 'đ. Kiểm lại rồi rút.'], 409);
    }
    $now = time();
    $pdo->prepare('INSERT INTO shift_closes (work_date, shift_id, shift_name, employee_id, opened_at, closed_at,
                     opening_cash, sales_cash, sales_transfer, member_cash, member_transfer, expense_cash,
                     expected_cash, counted_cash, diff, handover_cash, open_adjust, float_cash, mid, rut, note,
                     debt_cash, debt_transfer, debt_sale, income_cash, adjust_cash)
                   VALUES (?,NULL,\'\',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,1,?,?,?,?,?,?)')
        ->execute([shToday($now), (int)$u['id'], $d['opened_at'], $now,
                   $d['opening_cash'], $d['sales_cash'], $d['sales_transfer'], $d['member_cash'],
                   $d['member_transfer'], $d['expense_cash'], $d['expected_cash'], $counted,
                   $counted - $d['expected_cash'], $de, $d['open_adjust'], $de, trim((string)inp('note', '')),
                   $d['debt_cash'], $d['debt_transfer'], $d['debt_sale'], $d['income_cash'], $d['adjust_cash']]);
    $cid = (int)$pdo->lastInsertId();
    foreach (['sales', 'memberships', 'expenses', 'shift_checks', 'debt_payments', 'void_requests'] as $b)
      $pdo->exec("UPDATE $b SET close_id = $cid WHERE close_id IS NULL");
    $pdo->exec('COMMIT');
  } catch (Throwable $e) {
    try { $pdo->exec('ROLLBACK'); } catch (Throwable $e2) {}
    throw $e;
  }
  shAudit((int)$u['id'], 'drawer_rut', "#$cid phải có {$d['expected_cash']} đếm $counted để lại $de");
  out(['ok' => true, 'kind' => 'rut', 'id' => $cid, 'expected_cash' => $d['expected_cash'], 'counted_cash' => $counted,
       'diff' => $counted - $d['expected_cash'], 'handover_cash' => $de, 'transfer' => $d['transfer'], 'items' => []]);
}

/* Nhân viên đang ở bước nào của quy trình: vào ca → nhận ca → làm → chốt
   ca → ra ca. Màn "Chấm công" dựa vào đây để chỉ đúng một nút cần bấm. */
case 'gym_flow': {
  $u   = shRequireUser();
  $uid = (int)$u['id'];
  $d   = gDrawer();
  $st  = db()->prepare('SELECT clock_in_at FROM attendance WHERE employee_id = ? AND clock_out_at IS NULL');
  $st->execute([$uid]);
  $vao = $st->fetchColumn();
  $daChot = null;
  if ($vao !== false) {
    $st = db()->prepare('SELECT shift_name, closed_at, mid FROM shift_closes
                          WHERE employee_id = ? AND closed_at >= ? ORDER BY closed_at DESC LIMIT 1');
    $st->execute([$uid, (int)$vao]);
    if ($c = $st->fetch()) $daChot = ['shift_name' => $c['shift_name'], 'at' => (int)$c['closed_at'], 'mid' => (int)$c['mid']];
  }
  $ca = gCaList();
  $mo = array_values(array_filter($ca, function ($c) { return $c['can_open']; }));
  $r  = $d['received'];
  out(['ok' => true, 'received' => $r, 'mine' => $r && $r['employee_id'] === $uid,
       'closed' => $daChot, 'can_open' => $mo ? $mo[0] : null, 'shifts' => $ca, 'test_until' => gCheDoThu()]);
}

/* Bật / tắt chế độ thử quy trình. Bật thì 2 tiếng sau tự tắt. */
case 'test_mode': {
  $u = shRequireManager();
  $den = inp('on') ? time() + 2 * 3600 : 0;
  shSetSetting('gym_test_until', (string)$den);
  shAudit((int)$u['id'], 'test_mode', $den ? 'bật tới ' . date('H:i', $den) : 'tắt');
  out(['ok' => true, 'test_until' => $den]);
}

/* Chủ đặt tiền mặc định trong két (tiền lẻ để thối). */
case 'float_save': {
  $u = shRequireManager();
  $n = (int)inp('amount', -1);
  if ($n < 0 || $n > 50000000) out(['ok' => false, 'error' => 'Số tiền không hợp lệ.'], 400);
  shSetSetting('gym_float_cash', (string)$n);
  shAudit((int)$u['id'], 'float_save', (string)$n);
  out(['ok' => true, 'float_cash' => $n]);
}

case 'close_get': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $st = db()->prepare('SELECT c.*, e.name who FROM shift_closes c LEFT JOIN employees e ON e.id = c.employee_id WHERE c.id = ?');
  $st->execute([$id]);
  $c = $st->fetch();
  if (!$c) out(['ok' => false, 'error' => 'Không tìm thấy lần chốt này.'], 404);
  foreach ($c as $k => $v) if ($k !== 'who' && $k !== 'note' && $k !== 'shift_name' && $k !== 'work_date' && $v !== null) $c[$k] = (int)$v;
  $st = db()->prepare('SELECT c.*, e.name who FROM shift_checks c LEFT JOIN employees e ON e.id = c.employee_id
                        WHERE c.close_id = ? ORDER BY c.at');
  $st->execute([$id]);
  out(['ok' => true, 'close' => $c, 'items' => gDrawerItems($id, $u),
       'voids' => gNhamDs("v.status <> 'undo' AND v.close_id = " . (int)$id),
       'checks' => array_map('gLanDem', $st->fetchAll())]);
}

/* Lịch sử chốt ca theo ngày: cả hai ca, mỗi ca ai đăng ký gói gì, bán
   được gì, chi gì, đếm két ra sao. Hôm nay thì kèm luôn ca đang mở. */
case 'close_day': {
  shRequireManager();
  $ngay = (string)inp('date', '');
  if (!gNgay($ngay)) $ngay = shToday();
  $pdo = db();
  $st = $pdo->prepare('SELECT c.*, e.name who FROM shift_closes c LEFT JOIN employees e ON e.id = c.employee_id
                        WHERE c.work_date = ? ORDER BY c.closed_at');
  $st->execute([$ngay]);
  $ca = [];
  foreach ($st->fetchAll() as $c) {
    foreach ($c as $k => $v) if (!in_array($k, ['who', 'note', 'shift_name', 'work_date'], true) && $v !== null) $c[$k] = (int)$v;
    $kt = $pdo->prepare('SELECT c.*, e.name who FROM shift_checks c LEFT JOIN employees e ON e.id = c.employee_id
                          WHERE c.close_id = ? ORDER BY c.at');
    $kt->execute([$c['id']]);
    $c['checks'] = array_map('gLanDem', $kt->fetchAll());
    $c['detail'] = gChiTiet((int)$c['id']);
    $ca[] = $c;
  }
  $mo = null;
  if ($ngay === shToday()) {
    $d = gDrawer();
    if ($d['count'] > 0 || $d['received']) $mo = $d + ['detail' => gChiTiet(null)];
  }
  /* Dịch vụ miễn phí (tặng buổi, bảo lưu không thu tiền) không qua két nên
     không nằm trong ca nào — liệt kê riêng để lịch sử ngày đủ cả. */
  $tu = strtotime("$ngay 00:00:00");
  $st = $pdo->prepare("SELECT m.member_id, mb.name member, m.package_name, m.kind, m.days, m.created_at, e.name who
                         FROM memberships m JOIN members mb ON mb.id = m.member_id
                         LEFT JOIN employees e ON e.id = m.employee_id
                        WHERE m.close_id = 0 AND m.method <> 'import' AND m.created_at >= ? AND m.created_at < ?
                        ORDER BY m.created_at");
  $st->execute([$tu, $tu + 86400]);
  $mienPhi = array_map(function ($r) {
    return ['member_id' => (int)$r['member_id'], 'member' => $r['member'], 'package_name' => $r['package_name'],
            'kind' => $r['kind'], 'days' => (int)$r['days'], 'at' => (int)$r['created_at'], 'who' => $r['who']];
  }, $st->fetchAll());

  /* Ai đi làm hôm đó, vào ra lúc mấy giờ — để biết ca nào ai làm. */
  $st = $pdo->prepare('SELECT a.clock_in_at, a.clock_out_at, e.name FROM attendance a JOIN employees e ON e.id = a.employee_id
                        WHERE a.work_date = ? ORDER BY a.clock_in_at');
  $st->execute([$ngay]);
  $lam = array_map(function ($r) {
    return ['name' => $r['name'], 'in' => (int)$r['clock_in_at'], 'out' => $r['clock_out_at'] === null ? null : (int)$r['clock_out_at']];
  }, $st->fetchAll());

  /* Mọi khoản CHUYỂN KHOẢN của các ca trong ngày (+ ca đang mở nếu là hôm
     nay) — để quản lý đối chiếu với app ngân hàng cuối ngày. Lấy theo dòng
     hiện tại: lễ tân / quản lý đổi tiền mặt ↔ chuyển khoản sau khi chốt thì
     tổng này đã theo cách mới. */
  $ids = array_map(function ($c) { return (int)$c['id']; }, $ca);
  $dk = [];
  if ($ids) $dk[] = 'close_id IN (' . implode(',', $ids) . ')';
  if ($mo) $dk[] = 'close_id IS NULL';
  $ck = [];
  if ($dk) {
    $w = '(' . implode(' OR ', $dk) . ')';
    $wS = str_replace('close_id', 's.close_id', $w); $wM = str_replace('close_id', 'm.close_id', $w); $wP = str_replace('close_id', 'p.close_id', $w);
    $rows = $pdo->query("SELECT 'sale' t, s.total amount, s.created_at at, e.name who, mb.name member, s.member_id,
                                (SELECT GROUP_CONCAT(name || ' ×' || qty, ', ') FROM sale_items WHERE sale_id = s.id) what
                           FROM sales s LEFT JOIN employees e ON e.id = s.employee_id LEFT JOIN members mb ON mb.id = s.member_id
                          WHERE s.method = 'transfer' AND $wS
                         UNION ALL
                         SELECT 'goi', m.price, m.created_at, e.name, mb.name, m.member_id, m.package_name
                           FROM memberships m JOIN members mb ON mb.id = m.member_id LEFT JOIN employees e ON e.id = m.employee_id
                          WHERE m.method = 'transfer' AND m.price > 0 AND $wM
                         UNION ALL
                         SELECT 'no', p.amount, p.created_at, e.name, mb.name, p.member_id, 'trả nợ'
                           FROM debt_payments p JOIN members mb ON mb.id = p.member_id LEFT JOIN employees e ON e.id = p.employee_id
                          WHERE p.method = 'transfer' AND $wP
                         ORDER BY at")->fetchAll();
    $ck = array_map(function ($r) {
      return ['type' => $r['t'], 'amount' => (int)$r['amount'], 'at' => (int)$r['at'], 'who' => (string)$r['who'],
              'member' => (string)$r['member'], 'member_id' => (int)$r['member_id'], 'what' => (string)$r['what']];
    }, $rows);
  }

  $lay = function (string $sql) use ($pdo, $ngay) { $st = $pdo->prepare($sql); $st->execute([$ngay]); return $st->fetchColumn() ?: null; };
  out(['ok' => true, 'date' => $ngay, 'today' => shToday(), 'closes' => $ca, 'open' => $mo, 'free' => $mienPhi, 'staff' => $lam, 'ck' => $ck,
       'prev' => $lay('SELECT MAX(work_date) FROM shift_closes WHERE work_date < ?'),
       'next' => $lay('SELECT MIN(work_date) FROM shift_closes WHERE work_date > ?')]);
}

/* ===== báo cáo ===== */

case 'revenue': {
  shRequireManager();
  $thang = (string)inp('month', date('Y-m'));
  if (!preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $thang)) $thang = date('Y-m');
  $tu  = strtotime("$thang-01 00:00:00");
  $den = strtotime(date('Y-m-d', $tu) . ' +1 month');

  $lay = function (string $sql) use ($tu, $den) {
    $st = db()->prepare($sql); $st->execute([$tu, $den]); return $st->fetchAll();
  };
  $ngay = [];
  $mem  = $lay("SELECT price, method, created_at, member_id, kind FROM memberships
                 WHERE method IN ('cash','transfer') AND created_at >= ? AND created_at < ?");
  $sal  = $lay('SELECT total, method, created_at FROM sales WHERE created_at >= ? AND created_at < ?');
  $exp  = $lay("SELECT amount, created_at FROM expenses WHERE kind = 'chi' AND created_at >= ? AND created_at < ?");
  gTheoNgay($mem, 'price', $ngay, 'member');
  gTheoNgay($sal, 'total', $ngay, 'sale');
  gTheoNgay($exp, 'amount', $ngay, 'expense');
  gTheoNgay($lay('SELECT amount, method, created_at FROM debt_payments WHERE created_at >= ? AND created_at < ?'),
            'amount', $ngay, 'debtpay');
  krsort($ngay);

  $tong = ['member' => 0, 'sale' => 0, 'expense' => 0, 'cash' => 0, 'transfer' => 0, 'debt' => 0, 'debtpay' => 0];
  foreach ($ngay as $n) foreach ($tong as $k => $_) $tong[$k] += $n[$k];

  /* Món bán được, kèm lãi nếu đã khai giá nhập. Món chưa khai giá nhập thì
     không tính lãi — tính lãi bằng giá nhập 0 là báo lãi 100%, sai to. */
  $st = db()->prepare('SELECT i.name, SUM(i.qty) qty, SUM(i.qty * i.price) revenue,
                              SUM(CASE WHEN i.cost > 0 THEN i.qty * (i.price - i.cost) ELSE 0 END) profit,
                              SUM(CASE WHEN i.cost > 0 THEN 0 ELSE 1 END) no_cost
                         FROM sale_items i JOIN sales s ON s.id = i.sale_id
                        WHERE s.method <> \'free\' AND s.created_at >= ? AND s.created_at < ?
                        GROUP BY i.name ORDER BY revenue DESC');
  $st->execute([$tu, $den]);
  $mon = array_map(function ($r) {
    return ['name' => $r['name'], 'qty' => (int)$r['qty'], 'revenue' => (int)$r['revenue'],
            'profit' => (int)$r['no_cost'] > 0 ? null : (int)$r['profit']];
  }, $st->fetchAll());

  /* Hàng không thu tiền trong tháng, gom theo ai lấy — cuối tháng tính với
     phòng tóc, hoặc xem phòng tập dùng hết bao nhiêu. */
  $mien = [];
  foreach ($lay("SELECT s.id, s.free_to, i.name, i.qty, i.price, i.cost FROM sales s JOIN sale_items i ON i.sale_id = s.id
                  WHERE s.method = 'free' AND s.created_at >= ? AND s.created_at < ? ORDER BY s.created_at") as $r) {
    $k = $r['free_to'];
    if (!isset($mien[$k])) $mien[$k] = ['to' => $k, 'qty' => 0, 'value' => 0, 'cost' => 0, 'no_cost' => false, 'items' => [], 'don' => []];
    $mien[$k]['qty']   += (int)$r['qty'];
    $mien[$k]['value'] += (int)$r['qty'] * (int)$r['price'];
    $mien[$k]['cost']  += (int)$r['qty'] * (int)$r['cost'];
    if ((int)$r['cost'] <= 0) $mien[$k]['no_cost'] = true;
    $mien[$k]['items'][$r['name']] = ($mien[$k]['items'][$r['name']] ?? 0) + (int)$r['qty'];
    $mien[$k]['don'][$r['id']] = 1;
  }
  $mien = array_values(array_map(function ($m) {
    arsort($m['items']);
    $m['n'] = count($m['don']); unset($m['don']);
    $m['items'] = array_map(function ($t, $q) { return ['name' => (string)$t, 'qty' => $q]; }, array_keys($m['items']), $m['items']);
    return $m;
  }, $mien));
  usort($mien, function ($a, $b) { return $b['value'] <=> $a['value']; });

  /* Hội viên mới = người có lần đóng tiền ĐẦU TIÊN rơi vào tháng này.

     Phải CAST: PDO gửi tham số dạng chữ, mà cột MIN() của truy vấn con
     không mang kiểu số như cột thật — SQLite so số với chữ thì chữ luôn
     lớn hơn, nên điều kiện sai hết và lúc nào cũng ra 0. */
  $st = db()->prepare("SELECT COUNT(*) FROM (SELECT member_id, MIN(created_at) dau FROM memberships
                        WHERE method IN ('cash','transfer','import') GROUP BY member_id)
                        WHERE dau >= CAST(? AS INTEGER) AND dau < CAST(? AS INTEGER)");
  $st->execute([$tu, $den]);
  $moi = (int)$st->fetchColumn();

  $st = db()->prepare("SELECT c.id, c.work_date, c.shift_name, c.closed_at, c.expected_cash, c.counted_cash,
                              c.diff, c.handover_cash, c.rut, c.sales_transfer + c.member_transfer transfer, e.name who
                         FROM shift_closes c LEFT JOIN employees e ON e.id = c.employee_id
                        WHERE c.work_date LIKE ? ORDER BY c.closed_at DESC, c.id DESC");
  $st->execute([$thang . '%']);
  $chot = array_map(function ($r) {
    foreach (['id', 'closed_at', 'expected_cash', 'counted_cash', 'diff', 'handover_cash', 'rut', 'transfer'] as $k) $r[$k] = (int)$r[$k];
    /* Ca này có ai nhận ca không, nhận có khớp không, chốt lệch mấy món. */
    $st = db()->prepare('SELECT id, kind, cash_counted - cash_expected lech FROM shift_checks WHERE close_id = ?');
    $st->execute([$r['id']]);
    $r['received'] = null; $r['item_diff'] = 0;
    foreach ($st->fetchAll() as $c) {
      if ($c['kind'] === 'open') $r['received'] = ['cash_diff' => (int)$c['lech'], 'item_diff' => gSoLech((int)$c['id'])];
      else $r['item_diff'] = gSoLech((int)$c['id']);
    }
    return $r;
  }, $st->fetchAll());

  out(['ok' => true, 'month' => $thang, 'days' => array_values($ngay), 'total' => $tong,
       'products' => $mon, 'free' => $mien, 'closes' => $chot, 'debt_open' => (int)db()->query("SELECT
          COALESCE((SELECT SUM(total) FROM sales WHERE method = 'debt'), 0)
        - COALESCE((SELECT SUM(amount) FROM debt_payments), 0)")->fetchColumn(),
       'memberships' => count(array_filter($mem, function ($r) { return $r['kind'] === 'goi'; })),
       'new_members' => $moi]);
}

/* Ô tóm tắt trên đầu màn "Hôm nay" của chủ. */
/* Danh sách nhắc gia hạn + tháng này nhắc bao nhiêu người, bao nhiêu người quay lại. */
case 'renew_list': {
  shRequireManager();
  $dau = strtotime(date('Y-m-01', strtotime(shToday())) . ' 00:00:00');
  $st = db()->prepare('SELECT COUNT(DISTINCT member_id) FROM renew_notes WHERE created_at >= ?');
  $st->execute([$dau]);
  $nhac = (int)$st->fetchColumn();
  $st = db()->prepare("SELECT COUNT(DISTINCT x.member_id) n, COALESCE(SUM(x.price), 0) t FROM memberships x
                        WHERE x.kind = 'goi' AND x.method IN ('cash','transfer') AND x.created_at >= ?
                          AND EXISTS (SELECT 1 FROM renew_notes n WHERE n.member_id = x.member_id AND n.created_at < x.created_at AND n.created_at >= ?)");
  $st->execute([$dau, $dau]);
  $lai = $st->fetch();
  out(['ok' => true, 'rows' => gNhacList(), 'before' => NHAC_TRUOC, 'after' => NHAC_SAU,
       'month' => ['nhac' => $nhac, 'lai' => (int)$lai['n'], 'tien' => (int)$lai['t']],
       'mau' => ['truoc' => (string)shSetting('gym_nhac_truoc', ''), 'sau' => (string)shSetting('gym_nhac_sau', '')]]);
}

/* Đánh dấu đã nhắc (hoặc bỏ lần vừa đánh dấu). Bấm hai lần trong 10 phút —
   nhắn Zalo rồi gọi luôn — chỉ tính một. */
case 'renew_mark': {
  $u  = shRequireManager();
  db()->beginTransaction();
  $st = db()->prepare('SELECT id, end_date FROM members WHERE id = ?');
  $st->execute([(int)inp('member_id', 0)]);
  $m = $st->fetch();
  if (!$m) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);
  $st = db()->prepare('SELECT id, created_at FROM renew_notes WHERE member_id = ? AND end_date = ? ORDER BY created_at DESC, id DESC LIMIT 1');
  $st->execute([(int)$m['id'], $m['end_date']]);
  $cu = $st->fetch();
  if (inp('undo')) {
    if ($cu) db()->prepare('DELETE FROM renew_notes WHERE id = ?')->execute([(int)$cu['id']]);
    db()->commit();
    /* Người khác đã nhắc từ trước thì vẫn còn lần đó. */
    out(['ok' => true, 'nhac' => gNhacCuoi((int)$m['id'], (string)$m['end_date'])]);
  }
  $nay = time();
  if ($cu && $nay - (int)$cu['created_at'] < 600) $nay = (int)$cu['created_at'];
  else db()->prepare('INSERT INTO renew_notes (member_id, end_date, employee_id, created_at) VALUES (?,?,?,?)')
           ->execute([(int)$m['id'], $m['end_date'], (int)$u['id'], $nay]);
  db()->commit();
  out(['ok' => true, 'nhac' => ['at' => $nay, 'who' => $u['name']]]);
}

/* Câu nhắn mẫu. Để trống = dùng mẫu gốc của app. */
case 'renew_template': {
  $u = shRequireManager();
  $mau = [];
  foreach (['truoc', 'sau'] as $k) {
    $v = inp($k, '');
    $mau[$k] = is_string($v) ? mb_substr(trim($v), 0, 600) : '';
    shSetSetting('gym_nhac_' . $k, $mau[$k]);
  }
  shAudit((int)$u['id'], 'renew_template', '');
  out(['ok' => true, 'mau' => $mau]);
}

case 'gym_today': {
  shRequireManager();
  $nay = shToday();
  $tu  = strtotime("$nay 00:00:00");
  $den = $tu + 86400;
  $so  = function (string $sql, array $ts) { $st = db()->prepare($sql); $st->execute($ts); return (int)$st->fetchColumn(); };
  out(['ok' => true,
    'member'  => $so("SELECT COALESCE(SUM(price),0) FROM memberships WHERE method IN ('cash','transfer') AND created_at >= ? AND created_at < ?", [$tu, $den]),
    'member_n'=> $so("SELECT COUNT(*) FROM memberships WHERE kind = 'goi' AND method IN ('cash','transfer') AND created_at >= ? AND created_at < ?", [$tu, $den]),
    'luuy'    => $so("SELECT COUNT(*) FROM members WHERE (kind = 'kho' OR no_fp = 1) AND end_date > ?", [$nay]),
    'sale'    => $so('SELECT COALESCE(SUM(total),0) FROM sales WHERE created_at >= ? AND created_at < ?', [$tu, $den]),
    'expense' => $so("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE kind = 'chi' AND created_at >= ? AND created_at < ?", [$tu, $den]),
    'active'  => $so('SELECT COUNT(*) FROM members WHERE end_date > ?', [$nay]),
    'expiring'=> $so('SELECT COUNT(*) FROM members WHERE end_date > ? AND end_date <= ?', [$nay, shAddDays($nay, 5)]),
    'drawer'  => gDrawer(),
    'cards'   => (int)db()->query("SELECT COUNT(*) FROM member_cards WHERE status = 'pending'")->fetchColumn(),
    'fp_cho'  => (int)db()->query("SELECT COUNT(*) FROM member_fps_old WHERE status = ''")->fetchColumn(),
    'voids'   => gNhamDs("v.status = 'pending'"),
    'nhac'    => (function () {
      $c = array_filter(gNhacList(), function ($r) { return !$r['nhac']; });
      $sap = count(array_filter($c, function ($r) { return $r['left'] > 0; }));
      return ['sap' => $sap, 'het' => count($c) - $sap];
    })(),
  ]);
}

/* ===== đợt 4: tập quá hạn ===== */

/* Lễ tân bấm "Cho tập quá hạn". Mỗi ngày một lần; quá số lần cho phép thì
   máy quầy bị chặn, quản lý bấm thì vẫn ghi (extra = 1). */
case 'overdue_visit': {
  $u  = shRequireUser();
  $st = db()->prepare('SELECT * FROM members WHERE id = ?');
  $st->execute([(int)inp('member_id', 0)]);
  $m = $st->fetch();
  if (!$m) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);
  $od = gQuaHan($m);
  if (!$od) out(['ok' => false, 'error' => $m['end_date'] === '' ? 'Khách chưa đăng ký gói nào — đăng ký gói trước.'
                                                                 : 'Khách còn hạn, không phải tập quá hạn.'], 400);
  if ($od['today']) out(['ok' => true, 'od' => $od, 'already' => true]);
  $vuot = $od['n'] >= $od['max'];
  if ($vuot && !gLaQuanLy($u))
    out(['ok' => false, 'code' => 'over_limit',
         'error' => $m['name'] . ' đã tập quá hạn ' . $od['n'] . ' lần — phải gia hạn, hoặc nhờ quản lý cho tập thêm.'], 409);
  db()->prepare('INSERT OR IGNORE INTO overdue_visits (member_id, day, employee_id, extra, created_at) VALUES (?,?,?,?,?)')
      ->execute([(int)$m['id'], shToday(), (int)$u['id'], $vuot ? 1 : 0, time()]);
  shAudit((int)$u['id'], 'overdue_visit', "#{$m['id']} {$m['name']} lần " . ($od['n'] + 1));
  out(['ok' => true, 'od' => gQuaHan($m)]);
}

/* Bấm nhầm: lễ tân huỷ được lần ghi hôm nay; ngày cũ thì quản lý. */
case 'overdue_del': {
  $u  = shRequireUser();
  $st = db()->prepare('SELECT * FROM overdue_visits WHERE id = ?');
  $st->execute([(int)inp('id', 0)]);
  $v = $st->fetch();
  if (!$v) out(['ok' => false, 'error' => 'Không tìm thấy.'], 404);
  if (!gLaQuanLy($u) && $v['day'] !== shToday())
    out(['ok' => false, 'error' => 'Chỉ huỷ được lần ghi hôm nay — ngày cũ nhờ quản lý.'], 403);
  db()->prepare('DELETE FROM overdue_visits WHERE id = ?')->execute([(int)$v['id']]);
  shAudit((int)$u['id'], 'overdue_del', "#{$v['member_id']} {$v['day']}");
  out(['ok' => true]);
}

/* ===== đợt 4: công nợ ===== */

/* Khách được ghi nợ — để máy quầy chọn nhanh lúc bán. */
case 'debt_members': {
  $u  = shRequireUser();
  $ql = gLaQuanLy($u);
  $q  = trim((string)inp('q', ''));
  $dk = $ql && $q !== '' ? '' : 'debt_ok = 1';
  $ts = [];
  if ($q !== '') {
    foreach (explode(' ', gKhongDau($q)) as $tu) {
      if ($tu === '') continue;
      $dk .= ($dk ? ' AND ' : '') . "name_kd LIKE ? ESCAPE '\\'";
      $ts[] = '%' . addcslashes($tu, '%_\\') . '%';
    }
  }
  $st = db()->prepare('SELECT * FROM members' . ($dk ? " WHERE $dk" : '') . ' ORDER BY name_kd LIMIT 60');
  $st->execute($ts);
  out(['ok' => true, 'rows' => array_map(function ($m) {
    return ['id' => (int)$m['id'], 'name' => $m['name'], 'debt' => gNo((int)$m['id']),
            'debt_ok' => (int)$m['debt_ok'], 'debt_limit' => (int)$m['debt_limit']];
  }, $st->fetchAll())]);
}

/* Khách trả nợ: tiền vào két ca đang mở. */
case 'debt_pay': {
  $u = shRequireUser();
  gMoLuot();
  gPhaiNhanCa($u);
  $mid = (int)inp('member_id', 0);
  $st  = db()->prepare('SELECT name FROM members WHERE id = ?');
  $st->execute([$mid]);
  $ten = $st->fetchColumn();
  if ($ten === false) out(['ok' => false, 'error' => 'Không tìm thấy hội viên này.'], 404);
  $tien = (int)inp('amount', 0);
  $no   = gNo($mid);
  if ($tien <= 0) out(['ok' => false, 'error' => 'Nhập số tiền khách trả.'], 400);
  if ($tien > $no) out(['ok' => false, 'error' => 'Khách chỉ đang nợ ' . number_format($no, 0, ',', '.') . 'đ.'], 400);
  db()->prepare('INSERT INTO debt_payments (member_id, amount, method, employee_id, note, created_at) VALUES (?,?,?,?,?,?)')
      ->execute([$mid, $tien, gPhuongThuc(inp('method')), (int)$u['id'], trim((string)inp('note', '')), time()]);
  shAudit((int)$u['id'], 'debt_pay', "#$mid $ten $tien");
  gXongLuot(['ok' => true, 'debt' => gNo($mid)]);
}

case 'debt_pay_del': {
  $u  = shRequireUser();
  if (!gLaQuanLy($u)) out(['ok' => false, 'error' => 'Huỷ khoản trả nợ cần quản lý.'], 403);
  $st = db()->prepare('SELECT * FROM debt_payments WHERE id = ?');
  $st->execute([(int)inp('id', 0)]);
  $p = $st->fetch();
  if (!$p) out(['ok' => false, 'error' => 'Không tìm thấy.'], 404);
  gDuocXoa($u, $p['close_id'] === null ? null : (int)$p['close_id'], $p['employee_id']);
  db()->prepare('DELETE FROM debt_payments WHERE id = ?')->execute([(int)$p['id']]);
  shAudit((int)$u['id'], 'debt_pay_del', "#{$p['id']} {$p['amount']}");
  out(['ok' => true]);
}

/* Chủ xem ai đang nợ bao nhiêu. */
case 'debt_list': {
  shRequireManager();
  $rows = db()->query("SELECT m.id, m.name, m.debt_ok, m.debt_limit,
            COALESCE((SELECT SUM(total) FROM sales WHERE member_id = m.id AND method = 'debt'), 0)
          - COALESCE((SELECT SUM(amount) FROM debt_payments WHERE member_id = m.id), 0) no,
            (SELECT MAX(created_at) FROM sales WHERE member_id = m.id AND method = 'debt') last_debt,
            (SELECT MAX(created_at) FROM debt_payments WHERE member_id = m.id) last_pay
          FROM members m
         WHERE m.debt_ok = 1 OR EXISTS (SELECT 1 FROM sales WHERE member_id = m.id AND method = 'debt')
         ORDER BY no DESC, m.name_kd")->fetchAll();
  out(['ok' => true, 'rows' => array_map(function ($r) {
    return ['id' => (int)$r['id'], 'name' => $r['name'], 'debt' => (int)$r['no'], 'debt_ok' => (int)$r['debt_ok'],
            'debt_limit' => (int)$r['debt_limit'], 'last_debt' => (int)$r['last_debt'], 'last_pay' => (int)$r['last_pay']];
  }, $rows)]);
}

/* ===== đợt 4: thẻ HSSV ===== */

/* Danh sách chờ duyệt (kèm ảnh) và vài thẻ duyệt gần đây (không kèm ảnh). */
case 'card_list': {
  shRequireManager();
  $cot = 'c.id, c.member_id, c.membership_id, c.status, c.valid_until, c.note, c.created_at, c.reviewed_at, c.via,
          m.name member, e.name who, r.name reviewer, ms.package_name, ms.price';
  $tu  = 'FROM member_cards c JOIN members m ON m.id = c.member_id
          LEFT JOIN employees e ON e.id = c.employee_id LEFT JOIN employees r ON r.id = c.reviewed_by
          LEFT JOIN memberships ms ON ms.id = c.membership_id';
  $sua = function ($r) {
    foreach (['id', 'member_id', 'created_at', 'reviewed_at', 'price'] as $k) $r[$k] = $r[$k] === null ? null : (int)$r[$k];
    return $r;
  };
  $cho = array_map($sua, db()->query("SELECT $cot, c.photo $tu WHERE c.status = 'pending' ORDER BY c.id")->fetchAll());
  $xong = array_map($sua, db()->query("SELECT $cot $tu WHERE c.status <> 'pending' ORDER BY c.reviewed_at DESC LIMIT 30")->fetchAll());
  out(['ok' => true, 'pending' => $cho, 'done' => $xong, 'today' => shToday()]);
}

case 'card_photo': {
  shRequireManager();
  $st = db()->prepare('SELECT photo FROM member_cards WHERE id = ?');
  $st->execute([(int)inp('id', 0)]);
  $a = $st->fetchColumn();
  if ($a === false) out(['ok' => false, 'error' => 'Không tìm thấy ảnh.'], 404);
  out(['ok' => true, 'photo' => $a]);
}

/* Duyệt / từ chối. Duyệt thì ghi ngày hiệu lực — tới ngày đó gia hạn gói
   HSSV không phải chụp lại. */
case 'card_review': {
  $u  = shRequireManager();
  $st = db()->prepare('SELECT * FROM member_cards WHERE id = ?');
  $st->execute([(int)inp('id', 0)]);
  $c = $st->fetch();
  if (!$c) out(['ok' => false, 'error' => 'Không tìm thấy thẻ.'], 404);
  $duyet = (bool)inp('ok');
  $han   = (string)inp('valid_until', '');
  $ghi   = trim((string)inp('note', ''));
  if ($duyet && !gNgay($han)) out(['ok' => false, 'error' => 'Chọn ngày thẻ hết hiệu lực.'], 400);
  if (!$duyet && $ghi === '') out(['ok' => false, 'error' => 'Ghi lý do từ chối để lễ tân báo khách.'], 400);
  $tt = $duyet ? 'ok' : 'rejected';
  db()->prepare('UPDATE member_cards SET status = ?, valid_until = ?, note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
      ->execute([$tt, $duyet ? $han : '', $ghi, (int)$u['id'], time(), (int)$c['id']]);
  /* Khách gửi hai thẻ (chụp mờ, gửi lại): duyệt tấm này, từ chối tấm kia thì
     vẫn là ĐÃ DUYỆT. Trước đây tấm nào xem sau là đè lên tấm xem trước. */
  $st = db()->prepare("SELECT status, valid_until, note FROM member_cards WHERE member_id = ? AND status IN ('ok', 'pending', 'rejected')
                        ORDER BY CASE WHEN status = 'ok' AND valid_until >= ? THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END,
                                 valid_until DESC, reviewed_at DESC, id DESC LIMIT 1");
  $st->execute([(int)$c['member_id'], shToday()]);
  $nay = $st->fetch() ?: ['status' => $tt, 'valid_until' => $duyet ? $han : '', 'note' => $ghi];
  db()->prepare('UPDATE members SET student = ?, student_until = ?, student_note = ? WHERE id = ?')
      ->execute([$nay['status'], $nay['valid_until'], $nay['note'], (int)$c['member_id']]);
  shAudit((int)$u['id'], 'card_review', "#{$c['member_id']} $tt $han $ghi");
  out(['ok' => true]);
}

/* Chủ / quản lý xem lỗi gần đây (api/data/loi.log): lỗi máy chủ lẫn lỗi
   giao diện trên máy người dùng. Lỗi giống nhau gom một dòng kèm số lần —
   một lỗi lặp 50 lần không được đẩy 49 lỗi khác ra khỏi màn hình. */
case 'loi_log': {
  $u   = shRequireManager();
  $moc = (int)shSetting('loi_seen_' . (int)$u['id'], '0');
  $nhom = [];
  foreach (shLoiDoc(400) as $l) {
    /* Bỏ phần đuôi riêng từng lần (tên người, máy) khi gom lỗi giao diện. */
    $goc = strncmp($l['msg'], 'JS: ', 4) === 0 ? explode(' · ', $l['msg'])[0] : $l['msg'];
    $k = $l['action'] . '|' . $goc;
    if (!isset($nhom[$k]))
      $nhom[$k] = ['msg' => $goc, 'action' => $l['action'], 'kind' => strncmp($goc, 'JS: ', 4) === 0 ? 'js' : 'php',
                   'count' => 0, 'last' => $l['at'], 'first' => $l['at'], 'new' => 0,
                   'who' => strncmp($l['msg'], 'JS: ', 4) === 0 ? implode(' · ', array_slice(explode(' · ', $l['msg']), 1)) : ''];
    $nhom[$k]['count']++;
    $nhom[$k]['first'] = min($nhom[$k]['first'], $l['at']);
    if ($l['at'] > $moc) $nhom[$k]['new']++;
  }
  shSetSetting('loi_seen_' . (int)$u['id'], (string)time());
  out(['ok' => true, 'groups' => array_slice(array_values($nhom), 0, 60), 'php' => PHP_VERSION,
       'sqlite' => (string)db()->query('SELECT sqlite_version()')->fetchColumn(),
       'size' => (int)@filesize(shLoiFile())]);
}

case 'loi_clear': {
  $u = shRequireUser();
  if ($u['role'] !== 'owner') out(['ok' => false, 'error' => 'Chỉ chủ quán xoá được nhật ký lỗi.'], 403);
  @file_put_contents(shLoiFile(), '');
  shAudit((int)$u['id'], 'loi_clear', '');
  out(['ok' => true]);
}

/* ===== bộ phận ===== */

case 'dept_save': {
  $u    = shRequireManager();
  $id   = (int)inp('id', 0);
  $name = trim((string)inp('name', ''));
  $mau  = preg_match('/^#[0-9a-f]{6}$/i', (string)inp('color', '')) ? (string)inp('color') : '#22c55e';
  if ($name === '') out(['ok' => false, 'error' => 'Chưa đặt tên bộ phận.'], 400);
  try {
    if ($id > 0) db()->prepare('UPDATE departments SET name = ?, color = ? WHERE id = ?')->execute([$name, $mau, $id]);
    else {
      $sort = (int)db()->query('SELECT COALESCE(MAX(sort),0) + 1 FROM departments')->fetchColumn();
      db()->prepare('INSERT INTO departments (name, color, sort) VALUES (?,?,?)')->execute([$name, $mau, $sort]);
      $id = (int)db()->lastInsertId();
    }
  } catch (PDOException $e) {
    if (str_contains($e->getMessage(), 'UNIQUE')) out(['ok' => false, 'error' => 'Đã có bộ phận tên này.'], 409);
    throw $e;
  }
  shAudit((int)$u['id'], 'dept_save', "#$id $name");
  out(['ok' => true, 'id' => $id]);
}

/* Bộ phận đã có giờ công, lịch hay dòng lương thì KHÔNG xoá được — xoá đi
   là bảng công tháng trước mất chữ, bảng lương mất tên bên. Chỉ đổi tên. */
case 'dept_del': {
  $u  = shRequireManager();
  $id = (int)inp('id', 0);
  $n  = 0;
  foreach (['attendance', 'assignments', 'payroll_items'] as $b) {
    $st = db()->prepare("SELECT COUNT(*) FROM $b WHERE department_id = ?");
    $st->execute([$id]);
    $n += (int)$st->fetchColumn();
  }
  if ($n > 0) out(['ok' => false, 'error' => "Bộ phận này đã có $n dòng công / lịch / lương — giữ lại để bảng cũ còn đúng. Đổi tên thì được."], 409);
  if ((int)db()->query('SELECT COUNT(*) FROM departments')->fetchColumn() <= 1)
    out(['ok' => false, 'error' => 'Phải còn ít nhất một bộ phận.'], 409);
  db()->prepare('DELETE FROM availability WHERE department_id = ?')->execute([$id]);
  db()->prepare('DELETE FROM departments WHERE id = ?')->execute([$id]);
  shAudit((int)$u['id'], 'dept_del', "#$id");
  out(['ok' => true]);
}

default:
  out(['ok' => false, 'error' => 'Lệnh không hợp lệ: ' . $action], 400);
}
