<?php
// API Viva Academy: api/index.php?action=<действие>
// Ответы — JSON. Изменяющие запросы — POST с заголовком X-CSRF-Token.

declare(strict_types=1);
require __DIR__ . '/lib.php';
require __DIR__ . '/notify.php';

set_exception_handler(function (Throwable $e) {
    error_log('[viva-academy] ' . $e->getMessage());
    fail(500, 'server', 'Ошибка сервера. Попробуйте позже.');
});

start_session();
migrate();
$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];

// Вебхук Telegram: проверяется секрет, который сайт передал боту при подключении
if ($action === 'tg_webhook') {
    $secret = setting('tg_secret');
    if ($secret === '' || !hash_equals($secret, (string)($_SERVER['HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN'] ?? ''))) {
        fail(403, 'forbidden', 'Нет доступа.');
    }
    $upd = json_decode(file_get_contents('php://input') ?: '', true);
    if (is_array($upd)) {
        tg_handle_update($upd);
    }
    json_out(['ok' => true]);
}

// Регулярные задачи (напоминания, объявления о новых курсах). Безопасно вызывать часто: работа идёт не чаще раза в минуту.
if ($action === 'cron') {
    try {
        json_out(['ok' => true] + notify_tick());
    } catch (Throwable $e) {
        error_log('[viva-academy] cron: ' . $e->getMessage());
        json_out(['ok' => false, 'error' => mb_substr(get_class($e) . ': ' . $e->getMessage(), 0, 300)], 500);
    }
}

// Публичная проверка сертификата
if ($action === 'cert') {
    $id = substr((string)($_GET['id'] ?? ''), 0, 40);
    $r = q('SELECT u.name, r.course_id, r.passed_at, r.best FROM quiz_results r
            JOIN users u ON u.id = r.user_id WHERE r.cert_id = ?', [$id])->fetch();
    if (!$r) {
        // Сертификат по тесту с прежнего сайта тестирования
        try {
            $e = q('SELECT u.name, e.test, e.taken_at, e.score FROM external_results e
                    JOIN users u ON u.id = e.user_id WHERE e.cert_no = ? AND e.cert_no <> \'\' AND e.passed = 1', [$id])->fetch();
        } catch (Throwable $ex) {
            $e = false;
        }
        if (!$e) {
            fail(404, 'not_found', 'Сертификат не найден.');
        }
        json_out([
            'name' => $e['name'],
            'course' => $e['test'],
            'passedAt' => $e['taken_at'] ? strtotime($e['taken_at'] . ' UTC') * 1000 : null,
            'score' => (float)$e['score'] / 100,
        ]);
    }
    $c = courses()[$r['course_id']] ?? ['title' => $r['course_id']];
    json_out([
        'name' => $r['name'],
        'course' => $c['title'],
        'passedAt' => strtotime($r['passed_at'] . ' UTC') * 1000,
        'score' => (float)$r['best'],
    ]);
}

if ($action === 'me') {
    // Попутно — напоминания и объявления (после ответа, если сервер это умеет)
    // Ошибка здесь не должна портить ответ странице: ловим всё и только пишем в журнал.
    register_shutdown_function(function () {
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        }
        try {
            notify_tick();
        } catch (Throwable $e) {
            error_log('[viva-academy] tick: ' . $e->getMessage());
        }
    });
    try {
        $u = current_user();
        $selfRegister = setting('invite_code') !== '';
    } catch (PDOException $e) {
        fail(503, 'not_installed', 'Платформа ещё не установлена. Администратору: откройте api/install.php.');
    }
    if ($u) {
        touch_visit($u);
    }
    json_out([
        'user' => $u ? public_user($u) : null,
        'progress' => $u ? user_progress((int)$u['id']) : null,
        'csrf' => $_SESSION['csrf'],
        'passScore' => (float)config()['pass_score'],
        'selfRegister' => $selfRegister,
        // Номер выкладки: по нему открытая страница узнаёт, что вышла новая версия
        // Сводные цифры для главной — только вошедшим сотрудникам, без персональных данных
        'stats' => $u ? [
            'staff' => (int)q("SELECT COUNT(*) FROM users WHERE role IN ('user', 'head', 'consultant') AND active = 1")->fetchColumn(),
            'certs' => (int)q('SELECT COUNT(*) FROM quiz_results WHERE passed_at IS NOT NULL')->fetchColumn() + external_passed_total(),
        ] : null,
        // Версия схемы базы: по ней видно, что обновление базы после выкладки прошло
        'schema' => (function () { try { return setting('schema_version'); } catch (Throwable $e) { return ''; } })(),
        'version' => is_file(__DIR__ . '/version.txt') ? trim((string)file_get_contents(__DIR__ . '/version.txt')) : '',
    ]);
}

// Учебные материалы: список и файл — только вошедшим
if ($action === 'materials') {
    require_user();
    try {
        $rows = q('SELECT * FROM materials ORDER BY created_at DESC, id DESC')->fetchAll();
    } catch (Throwable $e) {
        $rows = [];
    }
    json_out(['materials' => array_map('material_row', $rows)]);
}
if ($action === 'material_file') {
    require_user();
    // Сессию отпускаем сразу: видео грузится долго и параллельными запросами, а сессия блокирует другие запросы
    session_write_close();
    $m = q('SELECT * FROM materials WHERE id = ?', [(int)($_GET['id'] ?? 0)])->fetch();
    if (!$m) {
        fail(404, 'not_found', 'Материал не найден.');
    }
    // Видео по ссылке хранится не у нас — отправляем на источник
    if (!empty($m['link'])) {
        header('Location: ' . $m['link'], true, 302);
        exit;
    }
    $type = material_type((string)$m['original_name']);
    // У презентации PowerPoint по умолчанию отдаём PDF-копию (если готова), с orig=1 — исходный файл
    $usePdf = is_ppt($type) && !empty($m['pdf']) && empty($_GET['orig']);
    $kind = $usePdf ? 'pdf' : $type;
    $origExt = strtolower(pathinfo((string)$m['original_name'], PATHINFO_EXTENSION));
    $ext = $kind === 'pdf' ? '.pdf' : '.' . $origExt;
    $name = preg_replace('/[^\p{L}\p{N} ._-]+/u', '', $m['title']) ?: 'material';
    $ascii = preg_replace('/[^A-Za-z0-9._-]+/', '_', pathinfo((string)$m['original_name'], PATHINFO_FILENAME));
    $ascii = preg_match('/[A-Za-z0-9]{2}/', $ascii) ? $ascii . $ext : 'vivaacademy-material-' . (int)$m['id'] . $ext;
    $videoMime = ['mov' => 'video/quicktime', 'webm' => 'video/webm'];
    $mime = ['pdf' => 'application/pdf', 'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
             'ppt' => 'application/vnd.ms-powerpoint', 'video' => $videoMime[$origExt] ?? 'video/mp4'];
    $size = (int)($usePdf ? $m['pdf_size'] : $m['size']);
    @set_time_limit(0);
    header('Content-Type: ' . $mime[$kind]);
    header('Cache-Control: private, max-age=86400');
    header('X-Content-Type-Options: nosniff');
    header('Accept-Ranges: bytes');
    // PowerPoint браузер показать не может — всегда отдаём как скачивание; PDF и видео — смотреть на сайте
    header('Content-Disposition: ' . (!empty($_GET['dl']) || is_ppt($kind) ? 'attachment' : 'inline')
        . '; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($name . $ext));
    // Перемотка видео: браузер просит часть файла (Range: bytes=начало-конец)
    $from = 0;
    $to = $size - 1;
    if (preg_match('/^bytes=(\d*)-(\d*)$/', (string)($_SERVER['HTTP_RANGE'] ?? ''), $rg) && ($rg[1] !== '' || $rg[2] !== '')) {
        if ($rg[1] === '') {
            $from = max(0, $size - (int)$rg[2]);
        } else {
            $from = (int)$rg[1];
            $to = $rg[2] === '' ? $size - 1 : min((int)$rg[2], $size - 1);
        }
        if ($from > $to || $from >= $size) {
            http_response_code(416);
            header('Content-Range: bytes */' . $size);
            exit;
        }
        http_response_code(206);
        header('Content-Range: bytes ' . $from . '-' . $to . '/' . $size);
    }
    header('Content-Length: ' . ($to - $from + 1));
    stream_upload($usePdf ? $m['pdf'] : $m['file'], $from, $to);
    exit;
}

// Конвертер презентаций PowerPoint → PDF (GitHub Actions, tools/convert-materials.py). Доступ — по ключу выкладки.
if (strpos($action, 'conv_') === 0) {
    if (!conv_key_ok()) {
        fail(403, 'forbidden', 'Нет доступа.');
    }
    if ($action === 'conv_next') {
        foreach (q('SELECT id, original_name, size, conv_tries FROM materials WHERE pdf IS NULL AND conv_tries < 3 ORDER BY id') as $r) {
            if (is_ppt(material_type((string)$r['original_name']))) {
                json_out(['material' => ['id' => (int)$r['id'], 'name' => $r['original_name'], 'size' => (int)$r['size']]]);
            }
        }
        json_out(['material' => null]);
    }
    if ($action === 'conv_source') {
        $m = q('SELECT file, size FROM materials WHERE id = ?', [(int)($_GET['id'] ?? 0)])->fetch();
        if (!$m) {
            fail(404, 'not_found', 'Материал не найден.');
        }
        header('Content-Type: application/octet-stream');
        header('Content-Length: ' . (int)$m['size']);
        stream_upload($m['file']);
        exit;
    }
    if ($action === 'conv_chunk') {
        $token = preg_replace('/[^a-f0-9]/', '', str_in('upload', 64));
        $index = (int)(input()['index'] ?? -1);
        $data = base64_decode((string)(input()['data'] ?? ''), true);
        if (strlen($token) !== 32 || $index < 0 || $index > 400 || $data === false || $data === '' || strlen($data) > 1024 * 1024) {
            fail(422, 'invalid', 'Некорректная часть файла.');
        }
        if ($index === 0) {
            if (material_magic($data) !== 'pdf') {
                fail(422, 'invalid', 'Это не PDF.');
            }
            q('DELETE FROM material_chunks WHERE upload = ?', [$token]);
        } elseif ((int)q('SELECT COUNT(*) FROM material_chunks WHERE upload = ?', [$token])->fetchColumn() !== $index) {
            fail(409, 'order', 'Нарушен порядок частей.');
        }
        put_chunk($token, $index, $data);
        json_out(['ok' => true]);
    }
    if ($action === 'conv_done' || $action === 'conv_fail') {
        $id = (int)(input()['id'] ?? 0);
        if ($action === 'conv_fail') {
            q('UPDATE materials SET conv_tries = conv_tries + 1, conv_error = ? WHERE id = ?', [str_in('error', 300), $id]);
            json_out(['ok' => true]);
        }
        $token = preg_replace('/[^a-f0-9]/', '', str_in('upload', 64));
        $size = strlen($token) === 32 ? upload_size($token) : 0;
        if (!$size) {
            fail(422, 'invalid', 'PDF не загружен.');
        }
        $old = q('SELECT pdf FROM materials WHERE id = ?', [$id])->fetchColumn();
        q("UPDATE materials SET pdf = ?, pdf_size = ?, conv_error = '' WHERE id = ?", [$token, $size, $id]);
        if ($old && $old !== $token) {
            q('DELETE FROM material_chunks WHERE upload = ?', [$old]);
        }
        json_out(['ok' => true, 'size' => $size]);
    }
    fail(404, 'not_found', 'Неизвестное действие.');
}

// Афиша мероприятий
if ($action === 'events') {
    $u = require_user();
    $up = q('SELECT * FROM events WHERE starts_at > ? ORDER BY starts_at', [gmdate('Y-m-d H:i:s', time() - 3 * 3600)])->fetchAll();
    $past = q('SELECT * FROM events WHERE starts_at <= ? ORDER BY starts_at DESC LIMIT 10', [gmdate('Y-m-d H:i:s', time() - 3 * 3600)])->fetchAll();
    $row = function ($e) use ($u) {
        return event_row($e, (int)$u['id'], in_array($u['role'], ['admin', 'editor'], true));
    };
    json_out(['upcoming' => array_map($row, $up), 'past' => array_map($row, $past),
              'telegram' => ['bot' => setting('tg_bot'), 'linked' => tg_chat_of((int)$u['id']) !== null]]);
}
if ($action === 'event_regs') {
    require_viewer();
    $rows = q('SELECT u.name, u.login, u.branch, r.created_at, t.chat_id FROM event_regs r JOIN users u ON u.id = r.user_id
               LEFT JOIN tg_links t ON t.user_id = r.user_id WHERE r.event_id = ? ORDER BY u.branch, u.name', [(int)($_GET['id'] ?? 0)])->fetchAll();
    json_out(['people' => array_map(function ($r) {
        return ['name' => demo_viewer() ? 'Сотрудник' : $r['name'], 'login' => demo_viewer() ? '' : $r['login'], 'branch' => $r['branch'], 'at' => $r['created_at'], 'tg' => $r['chat_id'] !== null];
    }, $rows)]);
}
if ($action === 'tg_status') {
    $u = require_user();
    $bot = setting('tg_bot');
    json_out(['bot' => $bot, 'linked' => tg_chat_of((int)$u['id']) !== null, 'link' => $bot !== '' ? tg_link_for((int)$u['id']) : null]);
}

// Топ-10 по результатам тестов — для всех вошедших сотрудников
if ($action === 'top') {
    $u = require_user();
    // Консультанты проходят свои курсы — у них отдельный топ-10 и свои места
    $rerank = function (array $list): array {
        foreach ($list as $i => &$r) {
            $prev = $list[$i - 1] ?? null;
            $r['place'] = $prev && $prev['points'] === $r['points'] && $prev['attempts'] === $r['attempts'] ? $prev['place'] : $i + 1;
        }
        unset($r);
        return $list;
    };
    $all = rating();
    $staff = $rerank(array_values(array_filter($all, function ($r) { return !$r['cons']; })));
    $cons = $rerank(array_values(array_filter($all, function ($r) { return $r['cons']; })));
    $viewer = in_array($u['role'], VIEWER_ROLES, true);
    $strip = function ($r) use ($u, $viewer) {
        $r['isMe'] = $r['id'] === (int)$u['id'];
        if (demo_viewer() && !$r['isMe']) {
            $r['name'] = demo_name($r['id']);
        }
        if ($viewer) {
            $r['uid'] = $r['id']; // руководству — чтобы показать перечень тестов сотрудника при наведении
        }
        unset($r['id'], $r['cons']);
        return $r;
    };
    $find = function (array $list) use ($u) {
        foreach ($list as $r) {
            if ($r['id'] === (int)$u['id']) {
                return $r;
            }
        }
        return null;
    };
    $mine = $find($staff);
    $mineC = $find($cons);
    json_out([
        'top' => array_map($strip, array_slice($staff, 0, 10)),
        'me' => $mine ? $strip($mine) : null,
        'total' => count($staff),
        'cons' => [
            'top' => array_map($strip, array_slice($cons, 0, 10)),
            'me' => $mineC ? $strip($mineC) : null,
            'total' => count($cons),
        ],
    ]);
}

// Рейтинг продаж по акциям: топ-10 для всех, мои продажи, полный список — руководителям
if ($action === 'sales') {
    $u = require_user();
    $periods = q('SELECT id, title, metric, created_at FROM sales_periods ORDER BY created_at DESC, id DESC')->fetchAll();
    if (!$periods) {
        json_out(['periods' => [], 'period' => null]);
    }
    // Показываем только самый свежий загруженный период: старые остаются в базе, но в рейтинге не видны
    $periods = array_slice($periods, 0, 1);
    $id = (int)$periods[0]['id'];
    $periodsOut = array_map(function ($x) { return ['id' => (int)$x['id'], 'title' => $x['title']]; }, $periods);
    // Рейтинг по бланку руководства: аптеки × товарные группы или продавцы × товарные группы
    $rep = q('SELECT data FROM sales_reports WHERE period_id = ?', [$id])->fetchColumn();
    if ($rep !== false) {
        $pr = q('SELECT * FROM sales_periods WHERE id = ?', [$id])->fetch();
        $data = json_decode($rep, true) ?: [];
        $viewer = in_array($u['role'], VIEWER_ROLES, true);
        $isPct = !empty($data['pct']);
        $isPlan = isset($data['people']);
        $r = $isPct ? sales_pct_report($data) : ($isPlan ? sales_plan_people($data) : sales_pharm_report($data));
        $sellers = null;
        $myKey = pharm_key((string)$u['branch']) ?: pharm_group_key((string)$u['branch']);
        if ($isPlan) {
            $meS = null;
            foreach ($r['sellers'] as $x) {
                if ($x['userId'] === (int)$u['id']) {
                    $meS = $x;
                    if ($x['branch'] !== '') {
                        $myKey = pharm_group_key($x['branch']);
                    }
                    break;
                }
            }
            $pubS = function ($x) use ($u, $viewer) {
                return ['place' => $x['place'], 'name' => demo_viewer() ? demo_name($x['userId']) : $x['name'], 'branch' => $x['branch'], 'plan' => $x['plan'], 'fact' => $x['fact'],
                        'pctQty' => $x['pctQty'], 'pctAvg' => $x['pctAvg'], 'done' => $x['done'],
                        'isMe' => $x['userId'] === (int)$u['id'], 'linked' => $viewer ? $x['userId'] !== null : null];
            };
            $sellers = ['top' => array_map($pubS, array_slice($r['sellers'], 0, 10)), 'total' => count($r['sellers']),
                        'me' => $meS ? $pubS($meS) + ['groups' => $meS['groups']] : null,
                        'all' => $viewer ? array_map($pubS, $r['sellers']) : null, 'noBranch' => $r['noBranch']];
        }
        $mine = null;
        foreach ($r['pharmacies'] as &$p) {
            $p['isMine'] = $myKey !== '' && $p['key'] === $myKey;
            if ($p['isMine']) {
                $mine = $p;
            }
            unset($p['groups'], $p['key'], $p['idx']);
        }
        unset($p);
        json_out([
            'periods' => $periodsOut,
            'period' => ['id' => (int)$pr['id'], 'title' => $pr['title'], 'kind' => $isPct ? 'pct' : ($isPlan ? 'plan' : 'pharmacy'), 'loaded' => strtotime($pr['created_at'] . ' UTC') * 1000],
            'sellers' => $sellers,
            'pharmacies' => $r['pharmacies'], 'brands' => $r['brands'], 'positions' => $r['positions'],
            'groupsCount' => $r['groupsCount'], 'pharmacists' => $r['pharmacists'], 'total' => count($r['pharmacies']),
            'mine' => $mine, 'myBranch' => (string)$u['branch'], 'viewer' => $viewer,
        ]);
    }
    [$period, $list, $promos] = sales_board($id);
    if (!$period) {
        fail(404, 'not_found', 'Период не найден.');
    }
    $viewer = in_array($u['role'], VIEWER_ROLES, true);
    $pub = function ($p) use ($u, $viewer) {
        return ['place' => $p['place'], 'name' => demo_viewer() ? demo_name($p['userId']) : $p['name'], 'branch' => $p['branch'], 'qty' => round($p['qty'], 2),
                'amount' => round($p['amount'], 2), 'value' => round($p['value'], 2), 'promoCount' => count($p['promos']),
                'isMe' => $p['userId'] === (int)$u['id'], 'linked' => $viewer ? $p['userId'] !== null : null];
    };
    // Аптеки — сумма продаж их сотрудников
    $myKey = pharm_group_key((string)$u['branch']);
    foreach ($list as $p) {
        if ($p['userId'] === (int)$u['id'] && $p['branch'] !== '') {
            $myKey = pharm_group_key($p['branch']);
        }
    }
    $pharmBoard = array_map(function ($x) use ($myKey) {
        $x['isMine'] = $myKey !== '' && $x['key'] === $myKey;
        unset($x['key']);
        return $x;
    }, sales_people_pharm($list, $period['metric']));
    $me = null;
    foreach ($list as $p) {
        if ($p['userId'] === (int)$u['id']) {
            $me = $pub($p) + ['promos' => array_map(function ($x) { return ['promo' => $x['promo'], 'qty' => round($x['qty'], 2), 'amount' => round($x['amount'], 2)]; }, $p['promos'])];
            break;
        }
    }
    json_out([
        'periods' => $periodsOut,
        'period' => ['id' => (int)$period['id'], 'title' => $period['title'], 'kind' => 'people', 'metric' => $period['metric'], 'loaded' => strtotime($period['created_at'] . ' UTC') * 1000],
        'top' => array_map($pub, array_slice($list, 0, 10)),
        'me' => $me,
        'total' => count($list),
        'promos' => array_map(function ($x) { return ['promo' => $x['promo'], 'qty' => round($x['qty'], 2), 'amount' => round($x['amount'], 2), 'leader' => demo_viewer() ? '' : $x['leader'], 'participants' => $x['participants']]; }, $promos),
        'all' => $viewer ? array_map($pub, $list) : null,
        'pharmBoard' => $pharmBoard,
        'myBranch' => (string)$u['branch'],
        'viewer' => $viewer,
    ]);
}

// Только чтение — GET, всё остальное — POST с CSRF-токеном
$readOnly = in_array($action, ['admin_users', 'admin_export', 'head_team', 'admin_visits'], true);
if ($method !== 'POST' && !$readOnly) {
    fail(405, 'method', 'Ожидается POST.');
}
if (!$readOnly) {
    check_csrf();
}
// Демо-доступ: только смотреть. Уроки и тесты можно пройти, но результат не сохраняется
$demoUser = current_user();
if (!$readOnly && $demoUser && is_demo($demoUser) && !in_array($action, ['login', 'logout', 'lesson', 'quiz', 'visit'], true)) {
    fail(403, 'demo', 'Это демо-доступ: смотреть можно всё, а изменять — нельзя.');
}

switch ($action) {
    case 'login':
        q('DELETE FROM login_attempts WHERE at < ?', [gmdate('Y-m-d H:i:s', time() - 900)]);
        $tries = (int)q('SELECT COUNT(*) FROM login_attempts WHERE ip = ?', [client_ip()])->fetchColumn();
        if ($tries >= 10) {
            fail(429, 'too_many', 'Слишком много попыток. Подождите 15 минут.');
        }
        $loginIn = mb_strtolower(edge_trim(str_in('login')));
        $u = q('SELECT * FROM users WHERE login = ?', [$loginIn])->fetch();
        if (!$u && latin_lookalikes($loginIn) !== $loginIn) {
            $u = q('SELECT * FROM users WHERE login = ?', [latin_lookalikes($loginIn)])->fetch();
        }
        // Пароль часто копируют из сообщения вместе с пробелами/невидимыми символами по краям — их не считаем;
        // русские буквы-двойники латинских (а/a, о/o, с/c…) тоже прощаем
        $pw = (string)(input()['password'] ?? '');
        $okPw = false;
        if ($u) {
            foreach (array_unique([$pw, edge_trim($pw), latin_lookalikes(edge_trim($pw))]) as $try) {
                if ($try !== '' && password_verify($try, $u['password_hash'])) {
                    $okPw = true;
                    break;
                }
            }
        }
        if (!$u || !$u['active'] || !$okPw) {
            q('INSERT INTO login_attempts (ip, at) VALUES (?, ?)', [client_ip(), now()]);
            if ($u) {
                try {
                    q('UPDATE users SET fail_count = fail_count + 1, last_fail_at = ? WHERE id = ?', [now(), $u['id']]);
                } catch (Throwable $e) {
                    // колонки ещё нет
                }
            }
            fail(401, 'bad_credentials', 'Неверный логин или пароль. Проверьте похожие символы: заглавная I и маленькая l, буква O и цифра 0, а также раскладку и Caps Lock.');
        }
        session_regenerate_id(true);
        $_SESSION['uid'] = (int)$u['id'];
        q('UPDATE users SET last_login = ? WHERE id = ?', [now(), $u['id']]);
        try {
            q('UPDATE users SET fail_count = 0 WHERE id = ?', [$u['id']]);
        } catch (Throwable $e) {
            // колонки ещё нет
        }
        touch_visit($u);
        json_out(['user' => public_user($u), 'progress' => user_progress((int)$u['id'])]);

    case 'logout':
        $_SESSION = ['csrf' => bin2hex(random_bytes(16))];
        session_regenerate_id(true);
        json_out(['ok' => true, 'csrf' => $_SESSION['csrf']]);

    case 'register':
        $code = setting('invite_code');
        if ($code === '' || !hash_equals($code, str_in('code', 60))) {
            fail(403, 'bad_code', 'Неверный код приглашения. Узнайте его у руководителя.');
        }
        $login = mb_strtolower(str_in('login'));
        $name = str_in('name');
        $password = (string)(input()['password'] ?? '');
        if (!valid_login($login) || $name === '' || mb_strlen($password) < 8) {
            fail(422, 'invalid', 'Заполните ФИО, логин (от 3 символов) и пароль (от 8 символов).');
        }
        if (q('SELECT 1 FROM users WHERE login = ?', [$login])->fetchColumn()) {
            fail(409, 'exists', 'Такой логин уже занят.');
        }
        q('INSERT INTO users (login, name, branch, position, role, password_hash, active, created_at, last_login)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
          [$login, $name, str_in('branch'), str_in('position'), 'user', password_hash($password, PASSWORD_DEFAULT), now(), now()]);
        $uid = (int)db()->lastInsertId();
        session_regenerate_id(true);
        $_SESSION['uid'] = $uid;
        json_out(['user' => public_user(current_user()), 'progress' => user_progress($uid)]);

    case 'lesson':
        $u = require_user();
        $course = courses()[str_in('course', 40)] ?? null;
        $idx = (int)(input()['lesson'] ?? -1);
        if (!$course || $idx < 0 || $idx >= $course['lessons']) {
            fail(422, 'invalid', 'Неизвестный урок.');
        }
        if (is_demo($u)) {
            json_out(['progress' => user_progress((int)$u['id'])]);
        }
        $exists = q('SELECT 1 FROM lesson_progress WHERE user_id = ? AND course_id = ? AND lesson_idx = ?',
                    [$u['id'], str_in('course', 40), $idx])->fetchColumn();
        if (!$exists) {
            q('INSERT INTO lesson_progress (user_id, course_id, lesson_idx, done_at) VALUES (?, ?, ?, ?)',
              [$u['id'], str_in('course', 40), $idx, now()]);
        }
        json_out(['progress' => user_progress((int)$u['id'])]);

    case 'quiz':
        $u = require_user();
        $cid = str_in('course', 40);
        $course = courses()[$cid] ?? null;
        $answers = input()['answers'] ?? null;
        if (!$course || !is_array($answers) || count($answers) !== count($course['answers'])) {
            fail(422, 'invalid', 'Некорректные ответы.');
        }
        $correct = 0;
        foreach ($course['answers'] as $i => $key) {
            if ((int)$answers[$i] === $key) {
                $correct++;
            }
        }
        $total = count($course['answers']);
        $score = $correct / $total;
        $passed = $score >= (float)config()['pass_score'];

        if (is_demo($u)) {
            json_out(['correct' => $correct, 'total' => $total, 'passed' => $passed, 'demo' => true, 'progress' => user_progress((int)$u['id'])]);
        }
        $prev = q('SELECT * FROM quiz_results WHERE user_id = ? AND course_id = ?', [$u['id'], $cid])->fetch();
        if ($prev) {
            $passedAt = $prev['passed_at'] ?: ($passed ? now() : null);
            $certId = $prev['cert_id'] ?: ($passed ? make_cert_id($cid) : null);
            q('UPDATE quiz_results SET best = ?, attempts = attempts + 1, passed_at = ?, cert_id = ?
               WHERE user_id = ? AND course_id = ?',
              [max((float)$prev['best'], $score), $passedAt, $certId, $u['id'], $cid]);
        } else {
            q('INSERT INTO quiz_results (user_id, course_id, best, attempts, passed_at, cert_id) VALUES (?, ?, ?, 1, ?, ?)',
              [$u['id'], $cid, $score, $passed ? now() : null, $passed ? make_cert_id($cid) : null]);
        }
        json_out(['correct' => $correct, 'total' => $total, 'passed' => $passed, 'progress' => user_progress((int)$u['id'])]);

    case 'profile':
        $u = require_user();
        if (is_staff($u)) {
            fail(403, 'forbidden', 'Данные сотрудника меняет руководитель.');
        }
        $name = str_in('name');
        if ($name === '') {
            fail(422, 'invalid', 'Укажите имя и фамилию.');
        }
        q('UPDATE users SET name = ?, branch = ?, position = ? WHERE id = ?',
          [$name, str_in('branch'), str_in('position'), $u['id']]);
        json_out(['user' => public_user(current_user())]);

    case 'password':
        $u = require_user();
        if (is_staff($u)) {
            fail(403, 'forbidden', 'Пароль сотрудникам выдаёт и меняет руководитель. Забыли пароль — обратитесь к нему.');
        }
        $new = (string)(input()['new'] ?? '');
        if (!password_verify((string)(input()['old'] ?? ''), $u['password_hash'])) {
            fail(422, 'bad_password', 'Текущий пароль указан неверно.');
        }
        if (mb_strlen($new) < 8) {
            fail(422, 'invalid', 'Новый пароль — не короче 8 символов.');
        }
        q('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($new, PASSWORD_DEFAULT), $u['id']]);
        json_out(['ok' => true]);

    /* ── Администрирование ── */

    // «Моя аптека» для заведующей: она и сотрудники её аптеки (по номеру аптеки в поле «Аптека»)
    case 'head_team':
        $me = require_user();
        if ($me['role'] !== 'head' && $me['role'] !== 'demo_head') {
            fail(403, 'forbidden', 'Раздел доступен заведующим аптеками.');
        }
        $keys = pharm_group_keys((string)$me['branch']);
        if (!$keys) {
            json_out(['branch' => '', 'users' => []]);
        }
        $rows = [];
        foreach (q("SELECT * FROM users WHERE role IN ('user', 'head', 'consultant') AND archived_at IS NULL ORDER BY name")->fetchAll() as $r) {
            if ((int)$r['id'] === (int)$me['id'] || array_intersect(pharm_group_keys((string)$r['branch']), $keys)) {
                $rows[] = $r;
            }
        }
        json_out(['branch' => (string)$me['branch'], 'users' => staff_rows($rows, $me)]);

    // Сотрудник на сайте: открыл страницы или читает урок (страница присылает отметку раз в несколько минут)
    case 'visit':
        $u = require_user();
        touch_visit($u, max(0, min(50, (int)(input()['n'] ?? 0))));
        json_out(['ok' => true]);

    // Журнал посещений для руководства: визиты за период, по дням и по сотрудникам
    case 'admin_visits':
        require_viewer();
        $tz = new DateTimeZone(TZ_LOCAL);
        $utc = new DateTimeZone('UTC');
        $local = function (string $sql) use ($tz, $utc): DateTime {
            return (new DateTime($sql, $utc))->setTimezone($tz);
        };
        $one = (int)($_GET['user'] ?? 0);
        if ($one > 0) {
            $list = q('SELECT started_at, last_at, views, device FROM visits WHERE user_id = ? ORDER BY started_at DESC LIMIT 100', [$one])->fetchAll();
            json_out(['visits' => array_map(function ($r) {
                return ['start' => $r['started_at'], 'end' => $r['last_at'], 'views' => (int)$r['views'], 'device' => $r['device']];
            }, $list)]);
        }
        $days = (int)($_GET['days'] ?? 30);
        if (!in_array($days, [7, 30, 90, 365], true)) {
            $days = 30;
        }
        $from = new DateTime('today', $tz);
        $from->modify('-' . ($days - 1) . ' days');
        $fromUtc = (clone $from)->setTimezone($utc)->format('Y-m-d H:i:s');
        $daily = [];
        for ($d = clone $from, $i = 0; $i < $days; $i++, $d->modify('+1 day')) {
            $daily[$d->format('Y-m-d')] = ['visits' => 0, 'users' => []];
        }
        $users = [];
        $recent = [];
        foreach (q('SELECT user_id, started_at, last_at, views, device FROM visits WHERE last_at >= ? ORDER BY started_at', [$fromUtc]) as $r) {
            $uid = (int)$r['user_id'];
            $day = $local($r['started_at'])->format('Y-m-d');
            if (!isset($daily[$day])) {
                $day = $from->format('Y-m-d'); // визит начался накануне и шёл после полуночи
            }
            $daily[$day]['visits']++;
            $daily[$day]['users'][$uid] = true;
            $sec = max(0, strtotime($r['last_at'] . ' UTC') - strtotime($r['started_at'] . ' UTC'));
            $x = $users[$uid] ?? ['id' => $uid, 'visits' => 0, 'days' => [], 'seconds' => 0, 'views' => 0, 'last' => '', 'devices' => []];
            $x['visits']++;
            $x['days'][$day] = true;
            $x['seconds'] += $sec;
            $x['views'] += (int)$r['views'];
            $x['last'] = max($x['last'], $r['last_at']);
            $x['devices'][$r['device']] = ($x['devices'][$r['device']] ?? 0) + 1;
            $users[$uid] = $x;
            $recent[] = ['id' => $uid, 'start' => $r['started_at'], 'end' => $r['last_at'], 'views' => (int)$r['views'], 'device' => $r['device']];
        }
        $since = q('SELECT MIN(started_at) FROM visits')->fetchColumn();
        json_out([
            'days' => $days,
            'since' => $since ?: null,
            'daily' => array_map(function ($k, $v) {
                return ['date' => $k, 'visits' => $v['visits'], 'users' => count($v['users'])];
            }, array_keys($daily), array_values($daily)),
            'users' => array_values(array_map(function ($x) {
                arsort($x['devices']);
                return ['id' => $x['id'], 'visits' => $x['visits'], 'days' => count($x['days']), 'minutes' => (int)round($x['seconds'] / 60),
                        'views' => $x['views'], 'last' => $x['last'], 'devices' => array_keys($x['devices'])];
            }, $users)),
            'recent' => array_slice(array_reverse($recent), 0, 300),
        ]);

    case 'admin_users':
        $viewer = require_viewer();
        $users = staff_rows(q('SELECT * FROM users ORDER BY name')->fetchAll(), $viewer);
        json_out(['users' => $users, 'inviteCode' => $viewer['role'] === 'admin' ? setting('invite_code') : '',
                  'telegram' => ['bot' => setting('tg_bot'),
                                 'linked' => (int)q('SELECT COUNT(*) FROM tg_links WHERE chat_id IS NOT NULL')->fetchColumn()],
                  'converter' => $viewer['role'] === 'admin' && setting('gh_token') !== '',
                  'headsFix' => $viewer['role'] !== 'demo' ? setting('heads_fix_2026_12') : '',
                  'consFix' => $viewer['role'] !== 'demo' ? (setting('cons_fix_2026_12b') ?: setting('cons_fix_2026_12')) : '']);

    case 'admin_user_save':
        $me = require_editor();
        // Помощник администратора ведёт только сотрудников аптек: руководство и администраторов не трогает
        $staffOnly = $me['role'] !== 'admin';
        $id = (int)(input()['id'] ?? 0);
        $login = mb_strtolower(str_in('login'));
        $name = str_in('name');
        $role = in_array(str_in('role'), ['admin', 'editor', 'owner', 'manager', 'demo', 'demo_head', 'head', 'consultant'], true) ? str_in('role') : 'user';
        if ($staffOnly && !in_array($role, STAFF_ROLES, true)) {
            fail(403, 'forbidden', 'Эту роль может назначить только администратор.');
        }
        if ($staffOnly && $id && !in_array((string)q('SELECT role FROM users WHERE id = ?', [$id])->fetchColumn(), STAFF_ROLES, true)) {
            fail(403, 'forbidden', 'Эту учётную запись может изменить только администратор.');
        }
        $active = !empty(input()['active']) ? 1 : 0;
        $password = (string)(input()['password'] ?? '');
        if (!valid_login($login) || $name === '') {
            fail(422, 'invalid', 'Укажите ФИО и логин (латиница, цифры, . _ @ - от 3 символов).');
        }
        if ($password !== '' && mb_strlen($password) < 8) {
            fail(422, 'invalid', 'Пароль — не короче 8 символов.');
        }
        $dup = q('SELECT id FROM users WHERE login = ? AND id <> ?', [$login, $id])->fetchColumn();
        if ($dup) {
            fail(409, 'exists', 'Такой логин уже занят.');
        }
        if ($id) {
            if ($id === (int)$me['id'] && ($role !== 'admin' || !$active)) {
                fail(422, 'self', 'Нельзя снять права или заблокировать самого себя.');
            }
            if (q('SELECT archived_at FROM users WHERE id = ?', [$id])->fetchColumn()) {
                $active = 0; // в архиве вход закрыт — сначала верните сотрудника из архива
            }
            q('UPDATE users SET login = ?, name = ?, branch = ?, position = ?, role = ?, active = ? WHERE id = ?',
              [$login, $name, str_in('branch'), str_in('position'), $role, $active, $id]);
            if ($password !== '') {
                q('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($password, PASSWORD_DEFAULT), $id]);
                try {
                    q('UPDATE users SET fail_count = 0, last_fail_at = NULL WHERE id = ?', [$id]);
                } catch (Throwable $e) {
                    // колонки ещё нет
                }
            }
        } else {
            if ($password === '') {
                fail(422, 'invalid', 'Задайте пароль для нового сотрудника.');
            }
            q('INSERT INTO users (login, name, branch, position, role, password_hash, active, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
              [$login, $name, str_in('branch'), str_in('position'), $role, password_hash($password, PASSWORD_DEFAULT), $active, now()]);
        }
        json_out(['ok' => true]);

    // Сверка со штатным списком (Excel: аптека; должность; ФИО): аптека, должность и роль заведующей.
    // dry — только показать, что изменится. Руководителей и администраторов не трогаем.
    case 'admin_staff_sync':
        require_editor();
        @set_time_limit(300);
        $rows = input()['rows'] ?? [];
        $dry = !empty(input()['dry']);
        $create = !empty(input()['create']);
        if (!is_array($rows) || count($rows) > 2000) {
            fail(422, 'invalid', 'Некорректный список.');
        }
        $users = [];      // действующие
        $index = [];
        $arch = [];       // в архиве: декрет, уволенные
        $archIndex = [];
        $addIndex = function (array &$idx, array $u) {
            $k = person_key((string)$u['name']);
            if ($k !== '') {
                $idx[$k][(int)$u['id']] = true;
                $w = explode(' ', $k);
                $idx[$w[1] . ' ' . $w[0]][(int)$u['id']] = true; // «Мария Иванова»
            }
        };
        $logins = [];
        foreach (q('SELECT * FROM users')->fetchAll() as $u) {
            $logins[$u['login']] = true;
            if (empty($u['archived_at'])) {
                $users[(int)$u['id']] = $u;
                $addIndex($index, $u);
            } else {
                $arch[(int)$u['id']] = $u;
                $addIndex($archIndex, $u);
            }
        }
        $out = ['changes' => [], 'same' => 0, 'created' => [], 'ambiguous' => [], 'skipped' => [], 'missing' => [],
                'archived' => [], 'restored' => []];
        $seen = [];
        $reasons = ['decree' => 'декрет', 'fired' => 'уволен'];
        if (!$dry) {
            db()->beginTransaction();
        }
        foreach ($rows as $row) {
            $name = mb_substr(trim(preg_replace('/\s+/u', ' ', (string)($row['name'] ?? ''))), 0, 120);
            $oldName = mb_substr(trim(preg_replace('/\s+/u', ' ', (string)($row['oldName'] ?? ''))), 0, 120);
            $branch = mb_substr(trim((string)($row['branch'] ?? '')), 0, 120);
            $position = mb_substr(trim((string)($row['position'] ?? '')), 0, 120);
            $role = in_array($row['role'] ?? '', STAFF_ROLES, true) ? $row['role'] : '';
            $status = isset($reasons[$row['status'] ?? '']) ? $row['status'] : '';
            $key = person_key($name);
            if ($key === '') {
                $out['skipped'][] = ['name' => $name, 'reason' => 'нужны фамилия и имя'];
                continue;
            }
            // Поиск: по ФИО из списка, затем по прежнему ФИО (сменила фамилию); сначала среди действующих, потом в архиве
            $ids = array_keys($index[$key] ?? []);
            $renamed = false;
            if (!$ids && $oldName !== '' && person_key($oldName) !== '') {
                $ids = array_keys($index[person_key($oldName)] ?? []);
                $renamed = (bool)$ids;
            }
            $inArch = false;
            if (!$ids) {
                $ids = array_keys($archIndex[$key] ?? []);
                if (!$ids && $oldName !== '' && person_key($oldName) !== '') {
                    $ids = array_keys($archIndex[person_key($oldName)] ?? []);
                    $renamed = (bool)$ids;
                }
                $inArch = (bool)$ids;
            }
            if (count($ids) > 1) {
                $pool = $inArch ? $arch : $users;
                $out['ambiguous'][] = ['name' => $name, 'branch' => $branch,
                    'candidates' => array_map(function ($id) use ($pool) { return $pool[$id]['name'] . ' · ' . $pool[$id]['branch']; }, $ids)];
                foreach ($ids as $id) {
                    $seen[$id] = true;
                }
                continue;
            }
            if (!$ids) {
                if ($status !== '') {
                    $out['skipped'][] = ['name' => $name, 'reason' => ($status === 'decree' ? 'в декрете' : 'уволен(а)') . ', в Академии нет — учётную запись не создаём'];
                    continue;
                }
                if (!$create) {
                    $out['created'][] = ['name' => $name, 'branch' => $branch, 'role' => $role ?: 'user'];
                    continue;
                }
                $w = explode(' ', $key);
                $base = translit_ru($w[0]) . '.' . mb_substr(translit_ru($w[1]), 0, 1);
                $login = $base;
                for ($i = 2; isset($logins[$login]); $i++) {
                    $login = $base . $i;
                }
                $logins[$login] = true;
                $password = make_password();
                if (!$dry) {
                    q('INSERT INTO users (login, name, branch, position, role, password_hash, active, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
                      [$login, $name, $branch, $position, $role ?: 'user', password_hash($password, PASSWORD_DEFAULT), now()]);
                }
                $out['created'][] = ['name' => $name, 'branch' => $branch, 'role' => $role ?: 'user', 'login' => $login, 'password' => $dry ? '' : $password];
                continue;
            }
            $u = $inArch ? $arch[$ids[0]] : $users[$ids[0]];
            $seen[(int)$u['id']] = true;
            if (!in_array($u['role'], STAFF_ROLES, true)) {
                $out['skipped'][] = ['name' => $name, 'reason' => 'это учётная запись руководителя — не меняем'];
                continue;
            }
            $set = [];
            if ($renamed) {
                $set['name'] = $name;
            }
            $a = pharm_group_keys((string)$u['branch']);
            $b = pharm_group_keys($branch);
            sort($a);
            sort($b);
            if ($branch !== '' && $a !== $b) {
                $set['branch'] = $branch;
            }
            if ($position !== '' && mb_strtolower(trim((string)$u['position'])) !== mb_strtolower($position)) {
                $set['position'] = $position;
            }
            if ($role !== '' && $role !== $u['role']) {
                $set['role'] = $role;
            }
            $reasonNow = (string)($u['archive_reason'] ?? '');
            $item = ['id' => (int)$u['id'], 'name' => $u['name'],
                'before' => array_intersect_key(['name' => $u['name'], 'branch' => $u['branch'], 'position' => $u['position'], 'role' => $u['role']], $set), 'after' => $set];
            $flag = [];   // архив: в архив / вернуть
            if ($status !== '' && (!$inArch || $reasonNow !== $reasons[$status])) {
                $flag = $inArch ? ['archive_reason' => $reasons[$status]]
                    : ['archived_at' => now(), 'active' => 0, 'archive_reason' => $reasons[$status]];
                $out['archived'][] = $item + ['reason' => $reasons[$status]];
            } elseif ($status === '' && $inArch) {
                if ($reasonNow !== 'декрет') {
                    $out['skipped'][] = ['name' => $u['name'], 'reason' => 'в архиве (' . ($reasonNow ?: 'уволен') . ') — если вернулся(ась), верните из архива в карточке'];
                    continue;
                }
                $flag = ['archived_at' => null, 'active' => 1, 'archive_reason' => ''];
                $out['restored'][] = $item;
            } elseif ($set) {
                $out['changes'][] = $item;
            } else {
                $out['same']++;
                continue;
            }
            $set += $flag;
            if (!$dry && $set) {
                $cols = implode(', ', array_map(function ($c) { return "$c = ?"; }, array_keys($set)));
                q("UPDATE users SET $cols WHERE id = ?", array_merge(array_values($set), [(int)$u['id']]));
            }
        }
        if (!$dry) {
            db()->commit();
        }
        foreach ($users as $id => $u) {
            if (!isset($seen[$id]) && in_array($u['role'], STAFF_ROLES, true)) {
                $out['missing'][] = ['name' => $u['name'], 'branch' => $u['branch'], 'role' => $u['role']];
            }
        }
        json_out($out);

    case 'admin_import':
        require_editor();
        // Хеширование паролей для сотен сотрудников занимает время
        @set_time_limit(300);
        $rows = input()['rows'] ?? [];
        if (!is_array($rows) || count($rows) > 2000) {
            fail(422, 'invalid', 'Некорректный список.');
        }
        $created = [];
        $skipped = [];
        db()->beginTransaction();
        foreach ($rows as $row) {
            $login = mb_strtolower(mb_substr(trim((string)($row['login'] ?? '')), 0, 120));
            $name = mb_substr(trim((string)($row['name'] ?? '')), 0, 120);
            if (!valid_login($login) || $name === '') {
                $skipped[] = ['login' => $login, 'reason' => 'неверные данные'];
                continue;
            }
            if (q('SELECT 1 FROM users WHERE login = ?', [$login])->fetchColumn()) {
                $skipped[] = ['login' => $login, 'reason' => 'логин занят'];
                continue;
            }
            $password = trim((string)($row['password'] ?? ''));
            if (mb_strlen($password) < 8) {
                $password = make_password();
            }
            q('INSERT INTO users (login, name, branch, position, role, password_hash, active, created_at)
               VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
              [$login, $name, mb_substr(trim((string)($row['branch'] ?? '')), 0, 120),
               mb_substr(trim((string)($row['position'] ?? '')), 0, 120), 'user',
               password_hash($password, PASSWORD_DEFAULT), now()]);
            $created[] = ['login' => $login, 'name' => $name, 'password' => $password,
                          'branch' => mb_substr(trim((string)($row['branch'] ?? '')), 0, 120)];
        }
        db()->commit();
        json_out(['created' => $created, 'skipped' => $skipped]);

    case 'admin_import_results':
        // Результаты со старого сайта тестирования: лучшая попытка сотрудника по каждому тесту.
        // Повторный импорт того же файла ничего не дублирует, а более высокий балл заменяет прежний.
        require_admin();
        @set_time_limit(300);
        $rows = input()['rows'] ?? [];
        if (!is_array($rows) || count($rows) > 5000) {
            fail(422, 'invalid', 'Некорректный список.');
        }
        $ids = [];
        $people = []; // для сверки по ФИО: слова имени каждого сотрудника
        foreach (q("SELECT id, login, name FROM users WHERE role IN ('user', 'head', 'consultant')") as $u) {
            $people[] = ['login' => $u['login'], 'w' => name_words((string)$u['name'])];
        }
        foreach (q('SELECT id, login FROM users') as $u) {
            $ids[$u['login']] = (int)$u['id'];
        }
        $added = 0; $updated = 0; $same = 0; $unknown = []; $unknownNames = []; $ambiguous = [];
        db()->beginTransaction();
        foreach ($rows as $row) {
            $login = mb_strtolower(trim((string)($row['login'] ?? '')));
            $test = mb_substr(trim((string)($row['test'] ?? '')), 0, 200);
            $fio = trim(preg_replace('/\s+/u', ' ', (string)($row['name'] ?? '')));
            if ($login === '' && $fio !== '') {
                // Файл без логинов: ищем по фамилии и имени в любом порядке, при совпадении — уточняем по отчеству
                $rw = array_flip(name_words($fio));
                $hit = array_values(array_filter($people, function ($p) use ($rw) {
                    return count($p['w']) >= 2 && isset($rw[$p['w'][0]], $rw[$p['w'][1]]);
                }));
                if (count($hit) > 1) {
                    $hit = array_values(array_filter($hit, function ($p) use ($rw) { return isset($p['w'][2], $rw[$p['w'][2]]); }));
                }
                if (count($hit) === 1) {
                    $login = $hit[0]['login'];
                } else {
                    if (count($hit) > 1) {
                        $ambiguous[$fio] = true;
                    } else {
                        $unknownNames[$fio] = true;
                    }
                    continue;
                }
            }
            if ($test === '' || !isset($ids[$login])) {
                if ($login !== '') {
                    $unknown[$login] = true;
                }
                continue;
            }
            $score = max(0, min(100, (float)($row['score'] ?? 0)));
            $date = strtotime((string)($row['date'] ?? ''));
            $vals = [$score, (int)($row['correct'] ?? 0), (int)($row['total'] ?? 0), !empty($row['passed']) ? 1 : 0,
                     $date ? gmdate('Y-m-d H:i:s', $date) : null, max(1, (int)($row['attempts'] ?? 1)),
                     mb_substr(trim((string)($row['cert'] ?? '')), 0, 80)];
            $prev = q('SELECT score FROM external_results WHERE user_id = ? AND test = ?', [$ids[$login], $test])->fetchColumn();
            if ($prev === false) {
                q('INSERT INTO external_results (score, correct, total, passed, taken_at, attempts, cert_no, user_id, test)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', array_merge($vals, [$ids[$login], $test]));
                $added++;
            } elseif ($score > (float)$prev) {
                q('UPDATE external_results SET score = ?, correct = ?, total = ?, passed = ?, taken_at = ?, attempts = ?, cert_no = ?
                   WHERE user_id = ? AND test = ?', array_merge($vals, [$ids[$login], $test]));
                $updated++;
            } else {
                $same++;
            }
        }
        db()->commit();
        json_out(['added' => $added, 'updated' => $updated, 'unchanged' => $same, 'unknownLogins' => array_keys($unknown),
                  'unknownNames' => array_keys($unknownNames), 'ambiguousNames' => array_keys($ambiguous)]);

    // Ручное добавление (или удаление) теста, сданного до запуска Академии: по сертификату или скриншоту сотрудника
    case 'admin_ext_result':
        require_admin();
        $in = input();
        $uid = (int)($in['id'] ?? 0);
        $test = mb_substr(trim(preg_replace('/\s+/u', ' ', (string)($in['test'] ?? ''))), 0, 200);
        if ($test === '' || !q('SELECT id FROM users WHERE id = ?', [$uid])->fetchColumn()) {
            fail(422, 'invalid', 'Укажите сотрудника и название теста.');
        }
        q('DELETE FROM external_results WHERE user_id = ? AND test = ?', [$uid, $test]);
        if (empty($in['del'])) {
            $score = (float)($in['score'] ?? 0);
            if ($score <= 0 || $score > 100) {
                fail(422, 'invalid', 'Результат — от 1 до 100%.');
            }
            $date = strtotime((string)($in['date'] ?? ''));
            q('INSERT INTO external_results (score, correct, total, passed, taken_at, attempts, cert_no, user_id, test)
               VALUES (?, 0, 0, 1, ?, 1, ?, ?, ?)',
              [$score, $date ? gmdate('Y-m-d H:i:s', $date) : null, mb_substr(trim((string)($in['cert'] ?? '')), 0, 80), $uid, $test]);
        }
        json_out(['ok' => true]);

    // Архив: уволенный сотрудник не может войти и не попадает в рейтинги и отчёты, но все его результаты сохраняются
    // Заведующие, которые участвуют в рейтинге выполнения плана (остальные заведующие пропускаются)
    case 'admin_plan_heads':
        require_editor();
        $ids = array_map('intval', (array)(input()['ids'] ?? []));
        q("UPDATE users SET plan_rating = 0 WHERE role = 'head'");
        foreach ($ids as $id) {
            q("UPDATE users SET plan_rating = 1 WHERE id = ? AND role = 'head'", [$id]);
        }
        json_out(['ok' => true, 'count' => count($ids)]);

    case 'admin_user_archive':
        $me = require_editor();
        $id = (int)(input()['id'] ?? 0);
        if ($id === (int)$me['id']) {
            fail(422, 'self', 'Нельзя отправить в архив самого себя.');
        }
        $role = q('SELECT role FROM users WHERE id = ?', [$id])->fetchColumn();
        if ($role === false) {
            fail(404, 'not_found', 'Сотрудник не найден.');
        }
        if ($me['role'] !== 'admin' && !in_array($role, STAFF_ROLES, true)) {
            fail(403, 'forbidden', 'Эту учётную запись может изменить только администратор.');
        }
        if (!empty(input()['on'])) {
            $reason = (input()['reason'] ?? '') === 'декрет' ? 'декрет' : 'уволен';
            q('UPDATE users SET archived_at = ?, active = 0, archive_reason = ? WHERE id = ?', [now(), $reason, $id]);
        } else {
            q("UPDATE users SET archived_at = NULL, active = 1, archive_reason = '' WHERE id = ?", [$id]);
        }
        json_out(['ok' => true]);

    case 'admin_reset_progress':
        require_admin();
        $id = (int)(input()['id'] ?? 0);
        q('DELETE FROM lesson_progress WHERE user_id = ?', [$id]);
        q('DELETE FROM quiz_results WHERE user_id = ?', [$id]);
        json_out(['ok' => true]);

    case 'admin_delete':
        $me = require_admin();
        $id = (int)(input()['id'] ?? 0);
        if ($id === (int)$me['id']) {
            fail(422, 'self', 'Нельзя удалить самого себя.');
        }
        q('DELETE FROM lesson_progress WHERE user_id = ?', [$id]);
        q('DELETE FROM quiz_results WHERE user_id = ?', [$id]);
        q('DELETE FROM external_results WHERE user_id = ?', [$id]);
        q('DELETE FROM users WHERE id = ?', [$id]);
        json_out(['ok' => true]);

    case 'admin_settings':
        require_admin();
        $code = str_in('inviteCode', 60);
        if ($code !== '' && mb_strlen($code) < 6) {
            fail(422, 'invalid', 'Код приглашения — не короче 6 символов.');
        }
        set_setting('invite_code', $code);
        json_out(['ok' => true]);

    case 'admin_export':
        if (require_viewer()['role'] === 'demo') {
            fail(403, 'demo', 'В демо-доступе выгрузка с данными сотрудников недоступна.');
        }
        $list = array_diff_key(courses(), heads_course_ids()); // курсы для заведующих и консультантов — не в общем прогрессе
        $lessons = [];
        foreach (q('SELECT user_id, course_id, COUNT(*) AS n FROM lesson_progress GROUP BY user_id, course_id') as $r) {
            $lessons[$r['user_id']][$r['course_id']] = (int)$r['n'];
        }
        $quiz = [];
        foreach (q('SELECT user_id, course_id, best, passed_at FROM quiz_results') as $r) {
            $quiz[$r['user_id']][$r['course_id']] = $r;
        }
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="viva-academy-progress-' . gmdate('Y-m-d') . '.csv"');
        $out = fopen('php://output', 'w');
        fwrite($out, "\xEF\xBB\xBF"); // BOM, чтобы Excel открыл кириллицу
        $extPassed = [];
        try {
            foreach (q('SELECT user_id, test FROM external_results WHERE passed = 1')->fetchAll() as $r) {
                $extPassed[$r['user_id']][$r['test']] = true;
            }
        } catch (Throwable $e) {
            // таблицы нет — колонка останется пустой
        }
        $head = ['ФИО', 'Логин', 'Аптека / филиал', 'Должность', 'Статус', 'Последний визит', 'Общий прогресс, %', 'Сертификатов', 'Сдано тестов до запуска Академии'];
        foreach ($list as $c) {
            $head[] = $c['title'];
        }
        fputcsv($out, $head, ';');
        foreach (q("SELECT * FROM users WHERE role IN ('user', 'head', 'consultant') ORDER BY CASE WHEN archived_at IS NULL THEN 0 ELSE 1 END, branch, name") as $u) {
            $sum = 0;
            $certs = 0;
            $old = $extPassed[$u['id']] ?? [];
            $cells = [];
            foreach ($list as $cid => $c) {
                $res = $quiz[$u['id']][$cid] ?? null;
                $passed = $res && $res['passed_at'];
                // Тест этого курса сдан на прежнем сайте до запуска Академии
                if (!$passed && !empty($c['legacy']) && isset($old[$c['legacy']])) {
                    $sum += 100;
                    $certs++;
                    $cells[] = 'сдан до запуска Академии';
                    continue;
                }
                $pct = (int)round((($lessons[$u['id']][$cid] ?? 0) + ($passed ? 1 : 0)) / ($c['lessons'] + 1) * 100);
                $sum += $pct;
                $certs += $passed ? 1 : 0;
                $cells[] = $passed ? 'сдан (' . round($res['best'] * 100) . '%)' : $pct . '%';
            }
            $safe = function ($v) {
                $v = (string)$v;
                return preg_match('/^[=+\-@]/', $v) ? "'" . $v : $v;
            };
            fputcsv($out, array_merge(array_map($safe, [
                $u['name'], $u['login'], $u['branch'], $u['position'],
                !empty($u['archived_at']) ? 'в архиве с ' . date('d.m.Y', strtotime($u['archived_at'] . ' UTC')) : ($u['active'] ? 'работает' : 'доступ закрыт'),
                $u['last_login'] ?? '',
            ]), [round($sum / max(1, count($list))), $certs, count($old)], $cells), ';');
        }
        exit;

    // Загрузка PDF, PowerPoint или видео частями (обходит ограничение хостинга на размер одного запроса)
    case 'admin_material_chunk':
        require_editor();
        $token = preg_replace('/[^a-f0-9]/', '', str_in('upload', 64));
        $index = (int)(input()['index'] ?? -1);
        $data = base64_decode((string)(input()['data'] ?? ''), true);
        // До 2000 частей по 512 КБ — около 1 ГБ (видео)
        if (strlen($token) !== 32 || $index < 0 || $index > 2000 || $data === false || $data === '' || strlen($data) > 1024 * 1024) {
            fail(422, 'invalid', 'Некорректная часть файла.');
        }
        if ($index === 0) {
            if (material_magic($data) === '') {
                fail(422, 'invalid', 'Можно загрузить PDF, презентацию PowerPoint (.pptx, .ppt) или видео (.mp4).');
            }
            q('DELETE FROM material_chunks WHERE upload = ?', [$token]);
        } elseif ((int)q('SELECT COUNT(*) FROM material_chunks WHERE upload = ?', [$token])->fetchColumn() !== $index) {
            fail(409, 'order', 'Загрузка прервалась. Начните заново.');
        }
        put_chunk($token, $index, $data);
        json_out(['ok' => true]);

    case 'admin_material_save':
        require_editor();
        $id = (int)(input()['id'] ?? 0);
        $title = str_in('title', 200);
        if ($title === '') {
            fail(422, 'invalid', 'Укажите название материала.');
        }
        $fields = [$title, str_in('brand', 120), str_in('category', 40), str_in('description', 2000), str_in('course', 40)];
        $link = video_link(str_in('link', 500));
        if (str_in('link', 500) !== '' && $link === '') {
            fail(422, 'invalid', 'Ссылка на видео должна начинаться с https://');
        }
        if ($id) {
            q('UPDATE materials SET title = ?, brand = ?, category = ?, description = ?, course_id = ? WHERE id = ?', array_merge($fields, [$id]));
            if ($link !== '') {
                q("UPDATE materials SET link = ? WHERE id = ? AND link <> ''", [$link, $id]);
            }
            json_out(['ok' => true]);
        }
        if ($link !== '') {
            q("INSERT INTO materials (title, brand, category, description, course_id, file, original_name, size, created_at, link) VALUES (?, ?, ?, ?, ?, '', '', 0, ?, ?)",
              array_merge($fields, [now(), $link]));
            if (!empty(input()['announce'])) {
                tg_broadcast('🎬 <b>Новое обучающее видео</b>' . "\n\n" . h($title) . ($fields[1] !== '' ? ' · ' . h($fields[1]) : '')
                    . "\n\n" . 'Смотреть: ' . site_url() . '#/materials');
            }
            json_out(['ok' => true]);
        }
        $token = preg_replace('/[^a-f0-9]/', '', str_in('upload', 64));
        $first = q('SELECT data FROM material_chunks WHERE upload = ? AND idx = 0', [$token])->fetchColumn();
        $name = str_in('name', 200);
        if ($first !== false && material_magic(chunk_data($first)) !== material_type($name)) {
            fail(422, 'invalid', 'Расширение файла не совпадает с содержимым. Загрузите PDF, .pptx, .ppt или .mp4.');
        }
        $size = strlen($token) === 32 ? upload_size($token) : 0;
        if (!$size) {
            fail(422, 'invalid', 'Сначала загрузите файл.');
        }
        q('INSERT INTO materials (title, brand, category, description, course_id, file, original_name, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          array_merge($fields, [$token, $name, $size, now()]));
        // Презентация PowerPoint: сразу запускаем конвертер PDF (если подключён токен GitHub)
        if (is_ppt(material_type($name))) {
            gh_dispatch();
        }
        if (!empty(input()['announce'])) {
            tg_broadcast('📚 <b>Новый учебный материал</b>' . "\n\n" . h($title) . ($fields[1] !== '' ? ' · ' . h($fields[1]) : '')
                . "\n\n" . 'Открыть: ' . site_url() . '#/materials');
        }
        // Части брошенных загрузок старше суток
        q('DELETE FROM material_chunks WHERE created_at < ? AND upload NOT IN (SELECT file FROM materials)
           AND upload NOT IN (SELECT pdf FROM materials WHERE pdf IS NOT NULL)', [gmdate('Y-m-d H:i:s', time() - 86400)]);
        json_out(['ok' => true]);

    case 'admin_material_delete':
        require_editor();
        $m = q('SELECT file, pdf FROM materials WHERE id = ?', [(int)(input()['id'] ?? 0)])->fetch();
        if ($m) {
            q('DELETE FROM material_chunks WHERE upload = ? OR upload = ?', [$m['file'], (string)$m['pdf']]);
            q('DELETE FROM materials WHERE id = ?', [(int)(input()['id'] ?? 0)]);
        }
        json_out(['ok' => true]);

    /* ── Telegram и афиша ── */

    case 'tg_unlink':
        $u = require_user();
        q('UPDATE tg_links SET chat_id = NULL WHERE user_id = ?', [$u['id']]);
        json_out(['ok' => true]);

    case 'event_register':
        $u = require_user();
        $e = q('SELECT * FROM events WHERE id = ?', [(int)(input()['id'] ?? 0)])->fetch();
        if (!$e) {
            fail(404, 'not_found', 'Мероприятие не найдено.');
        }
        if (empty(input()['on'])) {
            $was = q('DELETE FROM event_regs WHERE event_id = ? AND user_id = ?', [$e['id'], $u['id']])->rowCount();
            $chat = $was ? tg_chat_of((int)$u['id']) : null;
            if ($chat) {
                tg_send($chat, event_text($e, '❌ <b>Вы отменили запись на мероприятие</b>')
                    . "\n\n" . 'Напоминаний по нему больше не будет. Передумали — запишитесь снова: ' . site_url() . '#/events');
            }
            json_out(['ok' => true, 'telegram' => $chat !== null]);
        }
        if (event_ts($e) <= time()) {
            fail(422, 'closed', 'Регистрация закрыта: мероприятие уже началось.');
        }
        $already = q('SELECT 1 FROM event_regs WHERE event_id = ? AND user_id = ?', [$e['id'], $u['id']])->fetchColumn();
        if (!$already) {
            if ((int)$e['capacity'] > 0 && (int)q('SELECT COUNT(*) FROM event_regs WHERE event_id = ?', [$e['id']])->fetchColumn() >= (int)$e['capacity']) {
                fail(409, 'full', 'Мест больше нет.');
            }
            // Если до начала меньше суток — суточное напоминание не нужно, хватит подтверждения
            $soon = event_ts($e) - time() <= 86400 ? 1 : 0;
            q('INSERT INTO event_regs (event_id, user_id, created_at, reminded) VALUES (?, ?, ?, ?)', [$e['id'], $u['id'], now(), $soon]);
            $chat = tg_chat_of((int)$u['id']);
            if ($chat) {
                $text = event_text($e, '✅ <b>Вы записаны на мероприятие</b>') . ($e['link'] !== '' ? "\n" . '🔗 ' . h($e['link']) : '')
                    . "\n\n" . 'Напомню накануне и примерно за час до начала.'
                    . "\n\n" . '❗ В случае отмены напишите Анне Гольша.';
                tg_send($chat, $text);
            }
        }
        json_out(['ok' => true, 'telegram' => tg_chat_of((int)$u['id']) !== null]);

    case 'admin_event_save':
        require_editor();
        $id = (int)(input()['id'] ?? 0);
        $title = str_in('title', 200);
        $local = str_in('local', 20);
        $dt = DateTime::createFromFormat('Y-m-d\TH:i', $local, new DateTimeZone(TZ_LOCAL));
        if ($title === '' || !$dt) {
            fail(422, 'invalid', 'Укажите название, дату и время.');
        }
        $dt->setTimezone(new DateTimeZone('UTC'));
        $link = str_in('link', 300);
        if ($link !== '' && !preg_match('~^https?://~i', $link)) {
            fail(422, 'invalid', 'Ссылка должна начинаться с https://');
        }
        $vals = [$title, str_in('speaker', 200), str_in('description', 3000), str_in('place', 200), $link,
                 $dt->format('Y-m-d H:i:s'), max(0, (int)(input()['duration'] ?? 60)), max(0, (int)(input()['capacity'] ?? 0))];
        if ($id) {
            $old = q('SELECT starts_at FROM events WHERE id = ?', [$id])->fetchColumn();
            q('UPDATE events SET title = ?, speaker = ?, description = ?, place = ?, link = ?, starts_at = ?, duration = ?, capacity = ? WHERE id = ?', array_merge($vals, [$id]));
            if ($old !== false && $old !== $vals[5]) {
                q('UPDATE event_regs SET reminded = 0 WHERE event_id = ?', [$id]); // перенесли — напомним заново
            }
        } else {
            q('INSERT INTO events (title, speaker, description, place, link, starts_at, duration, capacity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', array_merge($vals, [now()]));
            $id = (int)db()->lastInsertId();
        }
        $sent = 0;
        $noLink = false;
        if (!empty(input()['announce'])) {
            $e = q('SELECT * FROM events WHERE id = ?', [$id])->fetch();
            $regsOnly = (input()['audience'] ?? '') === 'regs';
            $text = event_text($e, '📣 <b>' . (empty(input()['id']) ? 'Новое мероприятие в ВИВААКАДЕМИИ' : 'Мероприятие в ВИВААКАДЕМИИ') . '</b>');
            $note = str_in('note', 1000);
            if ($note !== '') {
                $text .= "\n\n" . '💬 ' . h($note);
            }
            if (!empty(input()['withLink'])) {
                if ($e['link'] !== '') {
                    $text .= "\n\n" . '🔗 Ссылка для подключения: ' . h($e['link']);
                } else {
                    $noLink = true;
                }
            }
            $text .= "\n\n" . ($regsOnly ? 'Афиша: ' : 'Записаться: ') . site_url() . '#/events';
            if ($regsOnly) {
                foreach (q('SELECT t.chat_id FROM event_regs r JOIN tg_links t ON t.user_id = r.user_id JOIN users u ON u.id = r.user_id
                            WHERE r.event_id = ? AND t.chat_id IS NOT NULL AND u.active = 1', [$id])->fetchAll() as $r) {
                    if (tg_send((string)$r['chat_id'], $text)) {
                        $sent++;
                    }
                    usleep(40000);
                }
            } else {
                $sent = tg_broadcast($text);
            }
        }
        json_out(['ok' => true, 'sent' => $sent, 'noLink' => $noLink]);

    case 'admin_event_delete':
        require_editor();
        q('DELETE FROM event_regs WHERE event_id = ?', [(int)(input()['id'] ?? 0)]);
        q('DELETE FROM events WHERE id = ?', [(int)(input()['id'] ?? 0)]);
        json_out(['ok' => true]);

    // Подключение бота: токен от @BotFather. Сайт сам проверяет его и настраивает вебхук.
    // Конвертер PowerPoint → PDF: токен GitHub для мгновенного запуска и ручной запуск
    case 'admin_conv_setup':
        require_admin();
        $token = trim(str_in('token', 300));
        if ($token === '') {
            set_setting('gh_token', '');
            json_out(['ok' => true, 'converter' => false]);
        }
        if (!preg_match('/^(github_pat_|ghp_)[A-Za-z0-9_]{20,255}$/', $token)) {
            fail(422, 'invalid', 'Это не похоже на токен GitHub: он начинается с github_pat_. Скопируйте его целиком.');
        }
        $code = gh_dispatch($token);
        if ($code !== 204) {
            fail(422, 'invalid', $code === 0 ? 'Сайт не смог связаться с GitHub. Попробуйте позже.'
                : 'GitHub не принял токен (код ' . $code . '). Проверьте, что выбран репозиторий CV-Inna-Shvets- и разрешение Actions: Read and write.');
        }
        set_setting('gh_token', $token);
        json_out(['ok' => true, 'converter' => true]);

    case 'admin_conv_kick':
        require_editor();
        if (setting('gh_token') === '') {
            fail(409, 'no_token', 'Конвертер не подключён: добавьте токен GitHub в кабинете руководителя.');
        }
        $code = gh_dispatch();
        if ($code !== 204) {
            fail(502, 'github', 'GitHub не запустил конвертер (код ' . $code . '). Возможно, токен истёк — замените его в кабинете руководителя.');
        }
        json_out(['ok' => true]);

    // Загрузка рейтинга продаж из Excel (файл разбирается в браузере, сюда приходят готовые строки)
    case 'admin_sales_import':
        require_editor();
        $title = str_in('title', 120);
        $rows = input()['rows'] ?? null;
        if ($title === '') {
            fail(422, 'invalid', 'Укажите период, например «1–15 ноября 2026».');
        }
        // Бланк руководства: аптеки × товарные группы
        $report = input()['report'] ?? null;
        if (is_array($report) && !empty($report['pct'])) {
            // Готовые проценты от маркетинга: аптеки и сотрудники
            $pctIn = function ($v) { return is_numeric($v) ? max(0.0, min(10.0, (float)$v)) : 0.0; };
            $ph = [];
            foreach (array_slice((array)($report['pharmacies'] ?? []), 0, 500) as $p) {
                $name = mb_substr(trim((string)($p['name'] ?? '')), 0, 200);
                if ($name !== '') {
                    $ph[] = ['name' => $name, 'pct' => $pctIn($p['pct'] ?? 0), 'n' => max(0, min(99, (int)($p['n'] ?? 0)))];
                }
            }
            $pp = [];
            foreach (array_slice((array)($report['people'] ?? []), 0, 3000) as $p) {
                $name = mb_substr(trim((string)($p['name'] ?? '')), 0, 160);
                if ($name !== '') {
                    $pp[] = ['name' => $name, 'branch' => mb_substr(trim((string)($p['branch'] ?? '')), 0, 200), 'pct' => $pctIn($p['pct'] ?? 0)];
                }
            }
            if (!$ph && !$pp) {
                fail(422, 'invalid', 'В файле не найдены проценты выполнения по аптекам или сотрудникам.');
            }
            // «Все из файла участвуют»: список уже проверен руководством — заведующих и консультантов не пропускаем
            $data = ['pct' => true, 'pharmacies' => $ph, 'people' => $pp] + (!empty(input()['all']) ? ['all' => true] : []);
            $db = db();
            $db->beginTransaction();
            try {
                if (!empty(input()['replace'])) {
                    foreach (q('SELECT id FROM sales_periods WHERE title = ?', [$title])->fetchAll() as $old) {
                        // Аптеки и сотрудники приходят разными файлами: недостающую часть берём из уже загруженного периода
                        $was = json_decode((string)q('SELECT data FROM sales_reports WHERE period_id = ?', [(int)$old['id']])->fetchColumn(), true);
                        if (is_array($was) && !empty($was['pct'])) {
                            if (!$data['people'] && !empty($was['people'])) {
                                $data['people'] = $was['people'];
                                if (!empty($was['all'])) {
                                    $data['all'] = true;
                                }
                            }
                            if (!$data['pharmacies'] && !empty($was['pharmacies'])) {
                                $data['pharmacies'] = $was['pharmacies'];
                            }
                        }
                        q('DELETE FROM sales_rows WHERE period_id = ?', [(int)$old['id']]);
                        q('DELETE FROM sales_reports WHERE period_id = ?', [(int)$old['id']]);
                        q('DELETE FROM sales_periods WHERE id = ?', [(int)$old['id']]);
                    }
                }
                q("INSERT INTO sales_periods (title, metric, created_at) VALUES (?, 'plan', ?)", [$title, now()]);
                $pid = (int)$db->lastInsertId();
                q('INSERT INTO sales_reports (period_id, data) VALUES (?, ?)', [$pid, json_encode($data, JSON_UNESCAPED_UNICODE)]);
                $db->commit();
            } catch (Throwable $e) {
                $db->rollBack();
                throw $e;
            }
            $calc = sales_pct_report($data);
            $unmatched = [];
            foreach ($calc['sellers'] as $x) {
                if ($x['userId'] === null) {
                    $unmatched[] = $x['name'] . ($x['branch'] !== '' ? ' — ' . $x['branch'] : '');
                }
            }
            if (!empty(input()['announce'])) {
                tg_broadcast('🏆 <b>Рейтинг выполнения плана</b>' . "\n\n" . 'Опубликованы итоги: ' . h($title)
                    . "\n\n" . 'Ваше место и место вашей аптеки: ' . site_url() . '#/sales');
            }
            json_out(['ok' => true, 'id' => $pid, 'kind' => 'plan', 'people' => count($data['people']), 'groups' => 0,
                      'matched' => count($data['people']) - count($unmatched), 'unmatched' => array_slice($unmatched, 0, 300), 'unmatchedCount' => count($unmatched),
                      'pharmacies' => count($data['pharmacies']), 'noBranch' => $calc['noBranch'],
                      'excluded' => array_map(function ($x) { return $x['name'] . ($x['branch'] !== '' ? ' — ' . $x['branch'] : '') . ($x['role'] === 'head' ? ' (заведующая)' : ' (консультант)'); }, $calc['excluded'])]);
        }
        if (is_array($report) && isset($report['people'])) {
            // Бланк по продавцам: колонки — сотрудники
            $pp = [];
            foreach ((array)$report['people'] as $p) {
                $name = mb_substr(trim((string)($p['name'] ?? '')), 0, 160);
                if ($name !== '') {
                    $pp[] = ['name' => $name, 'branch' => mb_substr(trim((string)($p['branch'] ?? '')), 0, 160)];
                }
            }
            $gs = [];
            foreach ((array)($report['groups'] ?? []) as $g) {
                $facts = array_map(function ($v) { return is_numeric($v) ? max(0.0, (float)$v) : 0.0; }, array_slice((array)($g['fact'] ?? []), 0, count($pp)));
                $plan1 = (float)($g['plan1'] ?? 0);
                $gname = mb_substr(trim((string)($g['name'] ?? '')), 0, 250);
                if ($gname !== '' && $plan1 > 0) {
                    $gs[] = ['brand' => mb_substr(trim((string)($g['brand'] ?? '')), 0, 120), 'name' => $gname, 'members' => (int)($g['members'] ?? 1), 'plan1' => $plan1, 'fact' => $facts];
                }
            }
            if (count($pp) < 1 || count($gs) < 1 || count($pp) > 3000 || count($gs) > 500) {
                fail(422, 'invalid', 'В бланке не найдены сотрудники или товарные группы с планом.');
            }
            $db = db();
            $db->beginTransaction();
            try {
                if (!empty(input()['replace'])) {
                    foreach (q('SELECT id FROM sales_periods WHERE title = ?', [$title])->fetchAll() as $old) {
                        q('DELETE FROM sales_rows WHERE period_id = ?', [(int)$old['id']]);
                        q('DELETE FROM sales_reports WHERE period_id = ?', [(int)$old['id']]);
                        q('DELETE FROM sales_periods WHERE id = ?', [(int)$old['id']]);
                    }
                }
                q("INSERT INTO sales_periods (title, metric, created_at) VALUES (?, 'plan', ?)", [$title, now()]);
                $pid = (int)$db->lastInsertId();
                q('INSERT INTO sales_reports (period_id, data) VALUES (?, ?)', [$pid, json_encode(['people' => $pp, 'groups' => $gs] + (!empty(input()['all']) ? ['all' => true] : []), JSON_UNESCAPED_UNICODE)]);
                $db->commit();
            } catch (Throwable $e) {
                $db->rollBack();
                throw $e;
            }
            $calc = sales_plan_people(['people' => $pp, 'groups' => $gs, 'all' => !empty(input()['all'])]);
            $unmatched = [];
            foreach ($calc['sellers'] as $x) {
                if ($x['userId'] === null) {
                    $unmatched[] = $x['name'] . ($x['branch'] !== '' ? ' — ' . $x['branch'] : '');
                }
            }
            if (!empty(input()['announce'])) {
                tg_broadcast('🏆 <b>Рейтинг продаж по акциям</b>' . "\n\n" . 'Опубликованы итоги: ' . h($title)
                    . "\n\n" . 'Ваше место и место вашей аптеки: ' . site_url() . '#/sales');
            }
            json_out(['ok' => true, 'id' => $pid, 'kind' => 'plan', 'people' => count($pp), 'groups' => count($gs),
                      'matched' => count($pp) - count($unmatched), 'unmatched' => array_slice($unmatched, 0, 300), 'unmatchedCount' => count($unmatched),
                      'pharmacies' => count($calc['pharmacies']), 'noBranch' => $calc['noBranch'],
                      'excluded' => array_map(function ($x) { return $x['name'] . ($x['branch'] !== '' ? ' — ' . $x['branch'] : '') . ($x['role'] === 'head' ? ' (заведующая)' : ' (консультант)'); }, $calc['excluded'])]);
        }
        if (is_array($report)) {
            $ph = [];
            foreach ((array)($report['pharmacies'] ?? []) as $p) {
                $name = mb_substr(trim((string)($p['name'] ?? '')), 0, 200);
                if ($name !== '') {
                    $ph[] = ['name' => $name, 'pharmacists' => max(0, (float)($p['pharmacists'] ?? 0))];
                }
            }
            $gs = [];
            foreach ((array)($report['groups'] ?? []) as $g) {
                $facts = array_map(function ($v) { return is_numeric($v) ? max(0.0, (float)$v) : 0.0; }, array_slice((array)($g['fact'] ?? []), 0, count($ph)));
                $plan1 = (float)($g['plan1'] ?? 0);
                $gname = mb_substr(trim((string)($g['name'] ?? '')), 0, 250);
                if ($gname !== '' && $plan1 > 0) {
                    $gs[] = ['brand' => mb_substr(trim((string)($g['brand'] ?? '')), 0, 120), 'name' => $gname, 'members' => (int)($g['members'] ?? 1), 'plan1' => $plan1, 'fact' => $facts];
                }
            }
            if (count($ph) < 1 || count($gs) < 1 || count($ph) > 500 || count($gs) > 500) {
                fail(422, 'invalid', 'В бланке не найдены аптеки или товарные группы с планом.');
            }
            $db = db();
            $db->beginTransaction();
            try {
                if (!empty(input()['replace'])) {
                    foreach (q('SELECT id FROM sales_periods WHERE title = ?', [$title])->fetchAll() as $old) {
                        q('DELETE FROM sales_rows WHERE period_id = ?', [(int)$old['id']]);
                        q('DELETE FROM sales_reports WHERE period_id = ?', [(int)$old['id']]);
                        q('DELETE FROM sales_periods WHERE id = ?', [(int)$old['id']]);
                    }
                }
                q("INSERT INTO sales_periods (title, metric, created_at) VALUES (?, 'pharmacy', ?)", [$title, now()]);
                $pid = (int)$db->lastInsertId();
                q('INSERT INTO sales_reports (period_id, data) VALUES (?, ?)', [$pid, json_encode(['pharmacies' => $ph, 'groups' => $gs], JSON_UNESCAPED_UNICODE)]);
                $db->commit();
            } catch (Throwable $e) {
                $db->rollBack();
                throw $e;
            }
            $known = [];
            foreach (q("SELECT branch FROM users WHERE active = 1 AND branch <> ''") as $u2) {
                $k = pharm_key((string)$u2['branch']);
                if ($k !== '') {
                    $known[$k] = ($known[$k] ?? 0) + 1;
                }
            }
            $withStaff = 0;
            foreach ($ph as $p) {
                if (isset($known[pharm_key($p['name'])])) {
                    $withStaff++;
                }
            }
            if (!empty(input()['announce'])) {
                tg_broadcast('🏆 <b>Рейтинг аптек по акциям</b>' . "\n\n" . 'Опубликованы итоги: ' . h($title)
                    . "\n\n" . 'Место вашей аптеки: ' . site_url() . '#/sales');
            }
            json_out(['ok' => true, 'id' => $pid, 'kind' => 'pharmacy', 'pharmacies' => count($ph), 'groups' => count($gs), 'withStaff' => $withStaff]);
        }
        if (!is_array($rows) || !$rows || count($rows) > 50000) {
            fail(422, 'invalid', 'В файле не найдено строк с продажами.');
        }
        $num = function ($v) { return is_numeric($v) ? max(0.0, (float)$v) : 0.0; };
        $clean = [];
        foreach ($rows as $r) {
            if (!is_array($r)) {
                continue;
            }
            $name = mb_substr(trim((string)($r['name'] ?? '')), 0, 160);
            $login = mb_substr(trim((string)($r['login'] ?? '')), 0, 120);
            if ($name === '' && $login === '') {
                continue;
            }
            $qty = $num($r['qty'] ?? 0);
            $amount = $num($r['amount'] ?? 0);
            if ($qty <= 0 && $amount <= 0) {
                continue;
            }
            $clean[] = [$name, $login, mb_substr(trim((string)($r['branch'] ?? '')), 0, 160), mb_substr(trim((string)($r['promo'] ?? '')), 0, 200), $qty, $amount];
        }
        if (!$clean) {
            fail(422, 'invalid', 'Нет строк с продажами больше нуля. Проверьте, какие колонки выбраны как количество или сумма.');
        }
        $metric = 'qty';
        foreach ($clean as $c) {
            if ($c[5] > 0) {
                $metric = 'amount';
                break;
            }
        }
        $match = sales_matcher();
        $db = db();
        $db->beginTransaction();
        try {
            if (!empty(input()['replace'])) {
                foreach (q('SELECT id FROM sales_periods WHERE title = ?', [$title])->fetchAll() as $old) {
                    q('DELETE FROM sales_rows WHERE period_id = ?', [(int)$old['id']]);
                    q('DELETE FROM sales_periods WHERE id = ?', [(int)$old['id']]);
                }
            }
            q('INSERT INTO sales_periods (title, metric, created_at) VALUES (?, ?, ?)', [$title, $metric, now()]);
            $pid = (int)$db->lastInsertId();
            $st = $db->prepare('INSERT INTO sales_rows (period_id, user_id, name, branch, promo, qty, amount) VALUES (?, ?, ?, ?, ?, ?, ?)');
            $unmatched = [];
            $matched = [];
            foreach ($clean as [$name, $login, $branch, $promo, $qty, $amount]) {
                $uid = $match($login, $name, $branch);
                $st->execute([$pid, $uid, $name !== '' ? $name : $login, $branch, $promo, $qty, $amount]);
                if ($uid === null) {
                    $unmatched[($name !== '' ? $name : $login) . ($branch !== '' ? ' — ' . $branch : '')] = true;
                } else {
                    $matched[$uid] = true;
                }
            }
            $db->commit();
        } catch (Throwable $e) {
            $db->rollBack();
            throw $e;
        }
        if (!empty(input()['announce'])) {
            tg_broadcast('🏆 <b>Рейтинг продаж по акциям</b>' . "\n\n" . 'Опубликованы итоги: ' . h($title)
                . "\n\n" . 'Ваше место и продажи: ' . site_url() . '#/sales');
        }
        json_out(['ok' => true, 'id' => $pid, 'rows' => count($clean), 'metric' => $metric,
                  'matched' => count($matched), 'unmatched' => array_slice(array_keys($unmatched), 0, 200), 'unmatchedCount' => count($unmatched)]);

    case 'admin_sales_delete':
        require_editor();
        $id = (int)(input()['id'] ?? 0);
        q('DELETE FROM sales_rows WHERE period_id = ?', [$id]);
        q('DELETE FROM sales_reports WHERE period_id = ?', [$id]);
        q('DELETE FROM sales_periods WHERE id = ?', [$id]);
        json_out(['ok' => true]);

    case 'admin_tg_setup':
        require_admin();
        $token = trim(str_in('token', 100));
        if ($token === '') {
            if (tg_token() !== '') {
                tg_api('deleteWebhook');
            }
            foreach (['tg_token', 'tg_bot', 'tg_secret'] as $k) {
                set_setting($k, '');
            }
            json_out(['ok' => true, 'bot' => '']);
        }
        if (!preg_match('/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/', $token)) {
            fail(422, 'invalid', 'Это не похоже на токен бота. Скопируйте его из сообщения @BotFather целиком.');
        }
        $me = tg_api('getMe', [], $token);
        if (!$me || empty($me['username'])) {
            fail(422, 'invalid', 'Telegram не принял токен. Проверьте, что он скопирован полностью, или выпустите новый в @BotFather.');
        }
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
        $base = ($https ? 'https' : 'http') . '://' . $_SERVER['HTTP_HOST'] . rtrim(dirname(dirname($_SERVER['SCRIPT_NAME'])), '/') . '/';
        $secret = bin2hex(random_bytes(24));
        $hook = tg_api('setWebhook', ['url' => $base . 'api/index.php?action=tg_webhook', 'secret_token' => $secret,
                                      'allowed_updates' => ['message'], 'drop_pending_updates' => true], $token);
        if (!$hook) {
            fail(502, 'telegram', 'Бот найден, но Telegram не смог подключить адрес сайта. Сайт должен открываться по https.');
        }
        tg_api('setMyCommands', ['commands' => [
            ['command' => 'afisha', 'description' => 'Ближайшие мероприятия'],
            ['command' => 'stop', 'description' => 'Отключить уведомления'],
        ]], $token);
        set_setting('tg_token', $token);
        set_setting('tg_bot', $me['username']);
        set_setting('tg_secret', $secret);
        set_setting('site_url', $base);
        json_out(['ok' => true, 'bot' => $me['username']]);

    default:
        fail(404, 'unknown', 'Неизвестное действие.');
}
