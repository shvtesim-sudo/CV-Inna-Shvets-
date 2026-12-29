<?php
// Общие функции API: конфигурация, база данных, сессия, ответы.
// Совместимо с PHP 7.4+.

declare(strict_types=1);

function config(): array
{
    static $cfg = null;
    if ($cfg === null) {
        $file = __DIR__ . '/config.php';
        if (!is_file($file)) {
            fail(503, 'not_configured', 'Сервер не настроен: создайте api/config.php из config.sample.php');
        }
        $cfg = array_merge(['pass_score' => 0.8], require $file);
    }
    return $cfg;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $c = config();
        $pdo = new PDO($c['dsn'], $c['user'] ?? null, $c['password'] ?? null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        if (driver() === 'sqlite') {
            $pdo->exec('PRAGMA foreign_keys = ON');
        }
    }
    return $pdo;
}

function driver(): string
{
    return strpos(config()['dsn'], 'sqlite:') === 0 ? 'sqlite' : 'mysql';
}

function q(string $sql, array $params = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($params);
    return $st;
}

function now(): string
{
    return gmdate('Y-m-d H:i:s');
}

function courses(): array
{
    static $c = null;
    if ($c === null) {
        $c = require __DIR__ . '/answers.php';
    }
    return $c;
}

function schema(): array
{
    $sqlite = driver() === 'sqlite';
    $id = $sqlite ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'INT UNSIGNED AUTO_INCREMENT PRIMARY KEY';
    $ref = $sqlite ? 'INTEGER' : 'INT UNSIGNED';
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
    return array_merge([
        "CREATE TABLE IF NOT EXISTS users (
            id $id,
            login VARCHAR(120) NOT NULL UNIQUE,
            name VARCHAR(120) NOT NULL,
            branch VARCHAR(120) NOT NULL DEFAULT '',
            position VARCHAR(120) NOT NULL DEFAULT '',
            role VARCHAR(10) NOT NULL DEFAULT 'user',
            password_hash VARCHAR(255) NOT NULL,
            active TINYINT NOT NULL DEFAULT 1,
            created_at DATETIME NOT NULL,
            last_login DATETIME NULL,
            archived_at DATETIME NULL
        )$tail",
        "CREATE TABLE IF NOT EXISTS lesson_progress (
            user_id $ref NOT NULL,
            course_id VARCHAR(40) NOT NULL,
            lesson_idx INT NOT NULL,
            done_at DATETIME NOT NULL,
            PRIMARY KEY (user_id, course_id, lesson_idx),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$tail",
        "CREATE TABLE IF NOT EXISTS quiz_results (
            user_id $ref NOT NULL,
            course_id VARCHAR(40) NOT NULL,
            best DECIMAL(5,4) NOT NULL DEFAULT 0,
            attempts INT NOT NULL DEFAULT 0,
            passed_at DATETIME NULL,
            cert_id VARCHAR(40) NULL UNIQUE,
            PRIMARY KEY (user_id, course_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$tail",
        "CREATE TABLE IF NOT EXISTS settings (
            name VARCHAR(40) PRIMARY KEY,
            value VARCHAR(255) NOT NULL
        )$tail",
        "CREATE TABLE IF NOT EXISTS login_attempts (
            ip VARCHAR(45) NOT NULL,
            at DATETIME NOT NULL
        )$tail",
        // Результаты тестов, пройденных до запуска Академии (импорт со старого сайта тестирования)
        "CREATE TABLE IF NOT EXISTS external_results (
            user_id $ref NOT NULL,
            test VARCHAR(200) NOT NULL,
            score DECIMAL(5,2) NOT NULL DEFAULT 0,
            correct INT NOT NULL DEFAULT 0,
            total INT NOT NULL DEFAULT 0,
            passed TINYINT NOT NULL DEFAULT 0,
            taken_at DATETIME NULL,
            attempts INT NOT NULL DEFAULT 1,
            cert_no VARCHAR(80) NOT NULL DEFAULT '',
            PRIMARY KEY (user_id, test),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$tail",
        // Учебные материалы (презентации PDF), загруженные администратором
        "CREATE TABLE IF NOT EXISTS materials (
            id $id,
            title VARCHAR(200) NOT NULL,
            brand VARCHAR(120) NOT NULL DEFAULT '',
            category VARCHAR(40) NOT NULL DEFAULT '',
            description TEXT NULL,
            course_id VARCHAR(40) NOT NULL DEFAULT '',
            file VARCHAR(80) NOT NULL,
            original_name VARCHAR(200) NOT NULL DEFAULT '',
            size INT NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL,
            pdf VARCHAR(32) NULL,
            pdf_size INT NOT NULL DEFAULT 0,
            conv_tries INT NOT NULL DEFAULT 0,
            conv_error VARCHAR(300) NOT NULL DEFAULT '',
            link VARCHAR(500) NOT NULL DEFAULT ''
        )$tail",
        // Содержимое файлов материалов частями по 512 КБ (хранится в базе — не нужны права записи на диск)
        "CREATE TABLE IF NOT EXISTS material_chunks (
            upload VARCHAR(32) NOT NULL,
            idx INT NOT NULL,
            data " . ($sqlite ? 'BLOB' : 'MEDIUMBLOB') . " NOT NULL,
            created_at DATETIME NOT NULL,
            PRIMARY KEY (upload, idx)
        )$tail",
        // Привязка Telegram: код для ссылки t.me/<бот>?start=<код> и чат сотрудника
        "CREATE TABLE IF NOT EXISTS tg_links (
            user_id $ref NOT NULL PRIMARY KEY,
            chat_id VARCHAR(40) NULL,
            code VARCHAR(32) NULL,
            linked_at DATETIME NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$tail",
        // Афиша: мероприятия и записи на них
        "CREATE TABLE IF NOT EXISTS events (
            id $id,
            title VARCHAR(200) NOT NULL,
            speaker VARCHAR(200) NOT NULL DEFAULT '',
            description TEXT NULL,
            place VARCHAR(200) NOT NULL DEFAULT '',
            link VARCHAR(300) NOT NULL DEFAULT '',
            starts_at DATETIME NOT NULL,
            duration INT NOT NULL DEFAULT 60,
            capacity INT NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL
        )$tail",
        "CREATE TABLE IF NOT EXISTS event_regs (
            event_id $ref NOT NULL,
            user_id $ref NOT NULL,
            created_at DATETIME NOT NULL,
            reminded INT NOT NULL DEFAULT 0,
            PRIMARY KEY (event_id, user_id),
            FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$tail",
        // Рейтинг продаж по акциям: периоды (загрузка Excel от руководства 2 раза в месяц) и строки продаж
        "CREATE TABLE IF NOT EXISTS sales_periods (
            id $id,
            title VARCHAR(120) NOT NULL,
            metric VARCHAR(10) NOT NULL DEFAULT 'qty',
            created_at DATETIME NOT NULL
        )$tail",
        "CREATE TABLE IF NOT EXISTS sales_rows (
            id $id,
            period_id INT NOT NULL,
            user_id INT NULL,
            name VARCHAR(160) NOT NULL DEFAULT '',
            branch VARCHAR(160) NOT NULL DEFAULT '',
            promo VARCHAR(200) NOT NULL DEFAULT '',
            qty DOUBLE NOT NULL DEFAULT 0,
            amount DOUBLE NOT NULL DEFAULT 0
        )$tail",
        // Рейтинг аптек по выполнению плана акций: исходный бланк (план на фармацевта, фармацевты, продажи) в JSON
        "CREATE TABLE IF NOT EXISTS sales_reports (
            period_id INT NOT NULL PRIMARY KEY,
            data " . ($sqlite ? 'TEXT' : 'MEDIUMTEXT') . " NOT NULL
        )$tail",
        // Журнал посещений: визит — работа на сайте без перерыва дольше 30 минут
        "CREATE TABLE IF NOT EXISTS visits (
            id $id,
            user_id $ref NOT NULL,
            started_at DATETIME NOT NULL,
            last_at DATETIME NOT NULL,
            views INT NOT NULL DEFAULT 0,
            device VARCHAR(10) NOT NULL DEFAULT ''," . ($sqlite ? '' : "
            INDEX visits_user (user_id, last_at),
            INDEX visits_start (started_at),") . "
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )$tail",
    ], $sqlite ? [
        'CREATE INDEX IF NOT EXISTS visits_user ON visits (user_id, last_at)',
        'CREATE INDEX IF NOT EXISTS visits_start ON visits (started_at)',
    ] : []);
}

// Новые таблицы для уже установленной платформы: создаются один раз при первом запросе
const SCHEMA_VERSION = '17';
function migrate(): void
{
    try {
        if (setting('schema_version') === SCHEMA_VERSION) {
            return;
        }
    } catch (Throwable $e) {
        return; // платформа ещё не установлена — таблицы создаст установщик
    }
    try {
        foreach (schema() as $sql) {
            db()->exec($sql);
        }
        // Версия 6: PDF-копия презентаций PowerPoint (делает GitHub Actions, см. tools/convert-materials.py)
        foreach (['pdf VARCHAR(32) NULL', 'pdf_size INT NOT NULL DEFAULT 0', 'conv_tries INT NOT NULL DEFAULT 0', "conv_error VARCHAR(300) NOT NULL DEFAULT ''",
                  // Версия 7: видео по ссылке (Google Диск, YouTube) — файл не хранится в базе
                  "link VARCHAR(500) NOT NULL DEFAULT ''"] as $col) {
            try {
                db()->exec('ALTER TABLE materials ADD COLUMN ' . $col);
            } catch (Throwable $e) {
                // колонка уже есть
            }
        }
        // Версия 10: архив уволенных сотрудников (данные сохраняются, вход закрыт)
        try {
            db()->exec('ALTER TABLE users ADD COLUMN archived_at DATETIME NULL');
        } catch (Throwable $e) {
            // колонка уже есть
        }
        // Версия 15: счётчик неудачных входов — руководитель видит, доходит ли сотрудник до своей учётки
        // Версия 16: причина архива — «уволен» или «декрет» (из декрета возвращает сверка со штатным списком)
        foreach (['fail_count INT NOT NULL DEFAULT 0', 'last_fail_at DATETIME NULL', "archive_reason VARCHAR(40) NOT NULL DEFAULT ''",
                  // Версия 17: заведующая участвует в рейтинге выполнения плана (по умолчанию — нет)
                  'plan_rating INT NOT NULL DEFAULT 0'] as $col) {
            try {
                db()->exec('ALTER TABLE users ADD COLUMN ' . $col);
            } catch (Throwable $e) {
                // колонка уже есть
            }
        }
        seed();
        heads_fix();
        set_setting('schema_version', SCHEMA_VERSION);
    } catch (Throwable $e) {
        // Сайт продолжает работать; без новой таблицы недоступен только импорт старых результатов
        error_log('[viva-academy] migrate: ' . $e->getMessage());
    }
}

/* ── Заведующие из штатного списка (декабрь 2026) ──
   Разовое исправление: роль «заведующая» и её аптеки. ФИО в коде нет — только отпечатки
   «фамилия имя» и фамилии (sha256), по ним сверяются учётные записи на сервере. */
const HEADS_FIX = [
    ['527d56ea8884a46f8477', '64ce87808c38a1d14039', 'Аптека №2', 'Заведующий аптекой'],
    ['b01351abb08d39023324', '041c8c6f2fd3f50c4992', 'Аптека №3; Аптека №21', 'Заведующий аптекой'],
    ['94a324954ff042ca002c', '82ecb56b23b523ead879', 'Аптека №5', 'Заведующий аптекой'],
    ['a832ea1f09ec2373df0c', '4427abfec0357bfa1abe', 'Аптека №7; Аптека №14', 'Заведующий аптекой'],
    ['5e98f92c85947cfc70b8', 'eed2ce7d5b7dbad981a1', 'Аптека №8', 'Заведующий аптекой'],
    ['9b20296074f33af49ca6', '5192da98c9caf41b2f8c', 'Аптека №9', 'Заведующий аптекой'],
    ['754cf0d8ff917e7ec36e', '25defac348ec058f41d6', 'Аптека №13', 'Заведующий аптекой'],
    ['679eb310c385c0ae5e0f', 'ac9e37302748ee5d5c21', 'Аптека №16', 'Заведующий аптекой'],
    ['5165a3b04be2839ad122', 'e5f960b48ef5f11c5492', 'Аптека №17; ФП №71', 'Заведующий фармацевтическим пунктом'],
    ['54ba6b4028606b69c103', '2ac65d2f6ae092cf2f31', 'Аптека №18', 'Заведующий аптекой'],
    ['fde26f53755229a94c18', '6c9544cc8e032e6cd02b', 'Аптека №19', 'Заведующий аптекой'],
    ['49c36ea271906dfc8151', 'b5af25fd6e300815b4e7', 'Аптека №20; Аптека №24', 'Заведующий аптекой'],
    ['42f7bbe769b6c9de4521', '10f82febbd3ada032259', 'Аптека №22; ФП №4', 'Заведующий фармацевтическим пунктом'],
    ['e70739a553df9615c73a', 'dfde7e561f8c83daee33', 'Аптека №23', 'Заведующий аптекой'],
    ['6bd13c0f2736356ed04c', '93f99d2b00514058c57c', 'Аптека №25', 'Заведующий аптекой'],
    ['b6c7117c25a931548f6b', '8818e0d9c49854d9f91c', 'Аптека №26', 'Заведующий аптекой'],
    ['ac97af58a715d920a0b5', '76b3babe9918f6c2600b', 'Аптека №27', 'Заведующий аптекой'],
    ['872d4621f3d3ab34cae8', '05d1f25840a7d28b8bc0', 'ФП №2', 'Заведующий фармацевтическим пунктом'],
    ['419e483f354d1323391a', '8144eba2840c770fca00', 'ФП №3', 'Заведующий фармацевтическим пунктом'],
    ['63972bff07eaf2285f5e', 'b88ba403ae92a48a47c3', 'ФП №5', 'Заведующий фармацевтическим пунктом'],
    ['e4ec5a0c81d3de3dba33', 'f1824297ec8260caf79c', 'ФП №8', 'Заведующий фармацевтическим пунктом'],
    ['976683ae5211a33d9833', '14ff5f2b0dd4dbfbfc07', 'ФП №10', 'Заведующий фармацевтическим пунктом'],
    ['d8dc21999347ed94660e', 'b0f011bffb4cfa404b3d', 'ФП №11', 'Заведующий фармацевтическим пунктом'],
    ['43f63ad74b7ea8e8cc60', '5e2be47b30da00f26c62', 'ФП №14', 'Заведующий фармацевтическим пунктом'],
    ['4ad988d33b45df6787d2', 'ebd3caa85e739c91715d', 'ФП №15', 'Заведующий фармацевтическим пунктом'],
    ['ee2aa352b52fd1d1a8f9', 'd983337da4c45389f0b7', 'ФП №16', 'Заведующий фармацевтическим пунктом'],
    ['fba091d080d691c8ffdd', '9839507a8790a9de5092', 'ФП №18', 'Заведующий фармацевтическим пунктом'],
    ['160ba3b6bcb408c0f506', '84b5711497ddf325b78b', 'ФП №19', 'Заведующий фармацевтическим пунктом'],
    ['018add77612f9c9b6385', 'eed19dd7e1d6307f049c', 'ФП №20', 'Заведующий фармацевтическим пунктом'],
    ['6c6a16d1978c82388948', '0d132d566f5a513591a5', 'ФП №21', 'Заведующий фармацевтическим пунктом'],
    ['97a46ce68e45f29a2397', '125bf88125a64fe73dfa', 'ФП №22', 'Заведующий фармацевтическим пунктом'],
    ['0a64b8c2d279aedce5c4', '8324e82f96003b970541', 'ФП №28', 'Заведующий фармацевтическим пунктом'],
    ['2dbc17797a8a6f130b56', '97efac3aae31010a65b6', 'ФП №29', 'Заведующий фармацевтическим пунктом'],
    ['11e44a1eac1d6186c578', 'a62e31805da4b929b387', 'ФП №32', 'Заведующий фармацевтическим пунктом'],
    ['9a97efb828a3c022b115', 'cd4f1afb98b49de29022', 'ФП №34', 'Заведующий фармацевтическим пунктом'],
    ['f635ad533f1c924168e6', '4cbcafe1da89f8707b1f', 'ФП №37', 'Заведующий фармацевтическим пунктом'],
    ['ca653d136af08496f6c6', '275c7fc7139dd25feeaa', 'ФП №40', 'Заведующий фармацевтическим пунктом'],
    ['0a46e52e8c580ef59ed1', 'f17da3e569f20d8d11ac', 'ФП №42', 'Заведующий фармацевтическим пунктом'],
    ['45394119a8efe099b918', '62cac43758842f6ec87e', 'ФП №43', 'Заведующий фармацевтическим пунктом'],
    ['309cd52ef6a97f2e3a94', '5e2be47b30da00f26c62', 'ФП №44', 'Заведующий фармацевтическим пунктом'],
    ['a870ea8798ec68d9e3db', '0954cccb4017818e30c5', 'ФП №45', 'Заведующий фармацевтическим пунктом'],
    ['4638752c121a32406554', 'c639bf55522745e04df0', 'ФП №49', 'Заведующий фармацевтическим пунктом'],
    ['1c29617471f85167ba26', '28ca286ec63b4d1fa509', 'ФП №50', 'Заведующий фармацевтическим пунктом'],
    ['69dcd6c6cdb3d438a28e', 'ec1272e693ad5fc14470', 'ФП №54', 'Заведующий фармацевтическим пунктом'],
    ['442cf824ffa93ddac3f4', '092292d932258e2d89ba', 'ФП №55', 'Заведующий фармацевтическим пунктом'],
    ['0e73708c88b353cbcd37', 'aed4a9c7d23ac7ff5032', 'ФП №56', 'Заведующий фармацевтическим пунктом'],
    ['fbfae87b5e0e0d55942d', '53d874ca2fc5b21954fa', 'ФП №57', 'Заведующий фармацевтическим пунктом'],
    ['7a8a1068026b3239b63c', '964c481ece4143fdb9de', 'ФП №59', 'Заведующий фармацевтическим пунктом'],
    ['d5c5b1e9f1100a918188', '652038ae83ed4d7e7d62', 'ФП №62', 'Заведующий фармацевтическим пунктом'],
    ['600b8d936ccb3d500277', '5de9ae89038f6b0f801b', 'ФП №63', 'Заведующий фармацевтическим пунктом'],
    ['2ea40542849bfe93b981', 'fd3027e8429e5e65863f', 'ФП №64', 'Заведующий фармацевтическим пунктом'],
    ['2edf934d623b13e0bea7', '49defdaaf72b5dba7a43', 'ФП №68', 'Заведующий фармацевтическим пунктом'],
    ['032f1ff475d7fc1ed3d4', '7de8bd878e84dbe8664f', 'ФП №69', 'Заведующий фармацевтическим пунктом'],
    ['34179121ed3e7f4195ec', 'f995700f37d1e79533bb', 'ФП №72', 'Заведующий аптекой']
];

function head_hash(string $s): string
{
    return substr(hash('sha256', 'viva-head|' . $s), 0, 20);
}

// Консультанты из штатного списка (отмечены зелёным) — так же, без ФИО
const CONS_FIX = [
    ['c264f45a084e7c9b55c1', '15c2a6ff1c3de7f78aa9', 'Аптека №13', 'Продавец-консультант'],
    ['266f747d8db85871dea2', '82a048806f079723b519', 'Аптека №13', 'Продавец-консультант'],
    ['3df0c0c6551eb739127d', 'e5f960b48ef5f11c5492', 'Аптека №17', 'Продавец-консультант'],
    ['756a7193d8cebb87655f', '4a9ab584b5f152d649ee', 'Аптека №18', 'Продавец-консультант'],
    ['0bf69f6f0109bdf1d907', 'b4bede15b0b4fb80b027', 'Аптека №20', 'Продавец-консультант'],
    ['4bbaf1792a82c32bba8d', '6b3b38149e33e7751e8f', 'Аптека №20', 'Продавец-консультант'],
    ['ddd64311c656dfdfa9d9', '4b1ff9222e371acca679', 'Аптека №20', 'Продавец-консультант'],
    ['093f1ad96d27d4a6212a', '493e0c433492541c750d', 'Аптека №21', 'Продавец-консультант'],
    ['18cc9d199f06d3acbcb9', '9ba09dc15d17ac8ac624', 'Аптека №21', 'Продавец-консультант'],
    ['5d9575f73db4f2d5216a', 'b7f71ec922efeffc0a45', 'Аптека №23', 'Продавец-консультант'],
    ['6c1df307239299b9b60d', '9f9b0aca504317a71eb0', 'ФП №43', 'Продавец-консультант'],
    ['ba9d381852f7ad76a063', '62cac43758842f6ec87e', 'ФП №43', 'Продавец-консультант'],
    ['76e243cfd4513ea6e86e', '0a85ded2fb03d8422270', 'ФП №59', 'Консультант'],
    ['3a3a6a2fd493d32a759b', '114e47548197836199f6', 'ФП №59', 'Продавец-консультант'],
    ['a26b74a45e4eaeff1698', '44e37743e115abb4aa42', 'ФП №59', 'Продавец-консультант'],
    ['7b3c4a4e36d32e0fa4fb', '984a9648b4e71fa71097', 'ФП №62', 'Продавец-консультант'],
    ['43c47870806b1b879b6a', '3051572036162c4a8b7f', 'ФП №62', 'Продавец-консультант'],
    ['7e70f3a16d5075455ace', 'f0635ee2be5ce1b8c67f', 'ФП №63', 'Продавец-консультант'],
    ['ac5affc813ed43b2d347', '4a9ab584b5f152d649ee', 'ФП №63', 'Продавец-консультант'],
    ['a2817ca7d2716915895f', 'd713829f51c57064dc0e', 'ФП №71', 'Продавец-консультант'],
    ['73d489a3ba3e34a0cd63', 'd82da149513f22a7c939', 'ФП №71', 'Продавец-консультант']
];

function heads_fix(): void
{
    role_fix(HEADS_FIX, 'head', 'heads_fix_2026_12', '/завед/iu');
    role_fix(CONS_FIX, 'consultant', 'cons_fix_2026_12', '/консульт/iu');
    cons_fix2();
}

// Консультанты по зелёному списку (+ «Красота») — повторный, более полный проход.
// [хеш «фамилия имя», хеш «p|4 буквы фамилии + имя», аптека, должность]
const CONS_FIX2 = [
    ['c264f45a084e7c9b55c1', '00789f0882c18c552828', 'Аптека №13', 'Продавец-консультант'],
    ['266f747d8db85871dea2', '289f74fc18e825808690', 'Аптека №13', 'Продавец-консультант'],
    ['3df0c0c6551eb739127d', '867304a1d4989bffa91d', 'Аптека №17', 'Продавец-консультант'],
    ['756a7193d8cebb87655f', 'de0c90ac37a83b011421', 'Аптека №18', 'Продавец-консультант'],
    ['0bf69f6f0109bdf1d907', 'a112a5eea9dc7ccb876a', 'Аптека №20', 'Продавец-консультант'],
    ['4bbaf1792a82c32bba8d', '09dabce10fb33da669aa', 'Аптека №20', 'Продавец-консультант'],
    ['ddd64311c656dfdfa9d9', '67307b4414f8fd4d5cd0', 'Аптека №20', 'Продавец-консультант'],
    ['093f1ad96d27d4a6212a', 'ef556c170b9b9b91d3c9', 'Аптека №21', 'Продавец-консультант'],
    ['18cc9d199f06d3acbcb9', '5e100cce39df086d7c80', 'Аптека №21', 'Продавец-консультант'],
    ['5d9575f73db4f2d5216a', '18e6ffbf5b7a0b900c22', 'Аптека №23', 'Продавец-консультант'],
    ['6c1df307239299b9b60d', '37a336d97110d974a6fa', 'ФП №43', 'Продавец-консультант'],
    ['ba9d381852f7ad76a063', 'b28f5c87118bc17d2ded', 'ФП №43', 'Продавец-консультант'],
    ['76e243cfd4513ea6e86e', 'f37c154431fb1fe726b5', 'ФП №59', 'Консультант'],
    ['3a3a6a2fd493d32a759b', '74e387555165418f5386', 'ФП №59', 'Продавец-консультант'],
    ['a26b74a45e4eaeff1698', '645f70177e59fc42f614', 'ФП №59', 'Продавец-консультант'],
    ['7b3c4a4e36d32e0fa4fb', '9ec10b09dc911dec21bd', 'ФП №62', 'Продавец-консультант'],
    ['43c47870806b1b879b6a', 'cfbacfe02f86dc56c2d6', 'ФП №62', 'Продавец-консультант'],
    ['7e70f3a16d5075455ace', '4089816af04b812e78c3', 'ФП №63', 'Продавец-консультант'],
    ['ac5affc813ed43b2d347', '4abae8b99ffdbb236099', 'ФП №63', 'Продавец-консультант'],
    ['a2817ca7d2716915895f', '4becb172d2a07f5a7e06', 'ФП №71', 'Продавец-консультант'],
    ['73d489a3ba3e34a0cd63', '776605be73891162685f', 'ФП №71', 'Продавец-консультант'],
    ['f3a01c7a41f567efa0c4', '32ce2c9f710362913bbd', 'Магазин «Красота»', 'Консультант'],
    ['a21aca2f345409c00d66', '71eeff0c91cdedcd9c34', 'Магазин «Красота»', 'Консультант'],
];

function name_pre(string $a, string $b): string
{
    return head_hash('p|' . mb_substr($a, 0, 4) . ' ' . $b);
}

// Ставит роль «консультант» ВСЕМ учётным записям человека (и старой «фармацевтской», если есть дубль),
// в любой аптеке; если фамилия с опечаткой — по первым 4 буквам фамилии + имени в той же аптеке.
function cons_fix2(): void
{
    $flag = 'cons_fix_2026_12b';
    if (setting($flag) !== '') {
        return;
    }
    $byKey = [];
    $byPre = [];
    foreach (q("SELECT id, name, branch, position, role FROM users WHERE archived_at IS NULL AND role IN ('user', 'consultant')")->fetchAll() as $u) {
        $k = person_key((string)$u['name']);
        if ($k === '') {
            continue;
        }
        [$a, $b] = explode(' ', $k);
        $id = (int)$u['id'];
        $byKey[head_hash("$a $b")][$id] = $u;
        $byKey[head_hash("$b $a")][$id] = $u;
        $byPre[name_pre($a, $b)][$id] = $u;
        $byPre[name_pre($b, $a)][$id] = $u;
    }
    $fixed = 0;
    $same = 0;
    $miss = 0;
    $dup = 0;
    foreach (CONS_FIX2 as [$hk, $hp, $branch, $position]) {
        $want = pharm_group_keys($branch);
        // Опечатка в фамилии — засчитываем только в той же аптеке, чтобы не задеть однофамильца
        $c = ($byKey[$hk] ?? []) + array_filter($byPre[$hp] ?? [], function ($u) use ($want) {
            return (bool)array_intersect(pharm_group_keys((string)$u['branch']), $want);
        });
        if (!$c) {
            $miss++;
            continue;
        }
        if (count($c) > 1) {
            $dup++;
        }
        sort($want);
        foreach ($c as $u) {
            $set = [];
            if ($u['role'] !== 'consultant') {
                $set['role'] = 'consultant';
            }
            $have = pharm_group_keys((string)$u['branch']);
            sort($have);
            if ($have !== $want) {
                $set['branch'] = $branch;
            }
            if (!preg_match('/консульт/iu', (string)$u['position'])) {
                $set['position'] = $position;
            }
            if (!$set) {
                $same++;
                continue;
            }
            $cols = implode(', ', array_map(function ($col) { return "$col = ?"; }, array_keys($set)));
            q("UPDATE users SET $cols WHERE id = ?", array_merge(array_values($set), [(int)$u['id']]));
            $fixed++;
        }
    }
    set_setting($flag, "fixed $fixed, same $same, not found $miss, dup $dup");
}

// Разово ставит роль, аптеку и должность сотрудникам из списка; итог — в настройке $flag
function role_fix(array $list, string $role, string $flag, string $posRe): void
{
    if (setting($flag) !== '') {
        return;
    }
    $byKey = [];
    $bySur = [];
    foreach (q('SELECT id, name, branch, position, role FROM users WHERE archived_at IS NULL')->fetchAll() as $u) {
        $k = person_key((string)$u['name']);
        if ($k === '') {
            continue;
        }
        $w = explode(' ', $k);
        $byKey[head_hash($k)][(int)$u['id']] = $u;
        $byKey[head_hash($w[1] . ' ' . $w[0])][(int)$u['id']] = $u; // «Имя Фамилия»
        $bySur[head_hash($w[0])][(int)$u['id']] = $u;
        $bySur[head_hash($w[1])][(int)$u['id']] = $u;
    }
    $fixed = 0;
    $same = 0;
    $miss = 0;
    foreach ($list as [$hk, $hs, $branch, $position]) {
        $want = pharm_group_keys($branch);
        $c = $byKey[$hk] ?? [];
        if (count($c) !== 1) {
            // Имя записано иначе (Наталья / Наталия) — фамилия и та же аптека
            $c = array_filter($bySur[$hs] ?? [], function ($u) use ($want) {
                return (bool)array_intersect(pharm_group_keys((string)$u['branch']), $want);
            });
        }
        if (count($c) !== 1) {
            $miss++;
            continue;
        }
        $u = reset($c);
        if (!in_array($u['role'], STAFF_ROLES, true) || ($role === 'consultant' && $u['role'] === 'head')) {
            continue; // учётная запись руководителя (и заведующая для консультантов) — не трогаем
        }
        $have = pharm_group_keys((string)$u['branch']);
        sort($have);
        sort($want);
        $set = [];
        if ($u['role'] !== $role) {
            $set['role'] = $role;
        }
        if ($have !== $want) {
            $set['branch'] = $branch;
        }
        if (!preg_match($posRe, (string)$u['position'])) {
            $set['position'] = $position;
        }
        if (!$set) {
            $same++;
            continue;
        }
        $cols = implode(', ', array_map(function ($col) { return "$col = ?"; }, array_keys($set)));
        q("UPDATE users SET $cols WHERE id = ?", array_merge(array_values($set), [(int)$u['id']]));
        $fixed++;
    }
    set_setting($flag, "fixed $fixed, same $same, not found $miss");
}

/* ── Журнал посещений ── */

const VISIT_GAP = 1800; // перерыв дольше 30 минут — новый визит

function device_kind(): string
{
    $ua = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
    if (preg_match('/iPad|Tablet/i', $ua)) {
        return 'tablet';
    }
    return preg_match('/Mobile|Android|iPhone|iPod/i', $ua) ? 'phone' : 'pc';
}

// Отмечает, что сотрудник сейчас на сайте: продлевает текущий визит или начинает новый.
// $views — сколько страниц открыто с прошлой отметки. Сбой журнала не должен мешать работе сайта.
function touch_visit(array $u, int $views = 0): void
{
    if (is_demo($u)) {
        return;
    }
    try {
        $now = now();
        $v = q('SELECT id, last_at FROM visits WHERE user_id = ? ORDER BY last_at DESC LIMIT 1', [$u['id']])->fetch();
        if ($v && strtotime($v['last_at'] . ' UTC') > time() - VISIT_GAP) {
            q('UPDATE visits SET last_at = ?, views = views + ? WHERE id = ?', [$now, $views, $v['id']]);
            return;
        }
        q('INSERT INTO visits (user_id, started_at, last_at, views, device) VALUES (?, ?, ?, ?, ?)', [$u['id'], $now, $now, $views, device_kind()]);
        // «Последний визит» в кабинете: сессия живёт 30 дней, поэтому одной даты входа мало
        q('UPDATE users SET last_login = ? WHERE id = ?', [$now, $u['id']]);
        if (random_int(1, 200) === 1) {
            q('DELETE FROM visits WHERE started_at < ?', [gmdate('Y-m-d H:i:s', time() - 400 * 86400)]);
        }
    } catch (Throwable $e) {
        error_log('[viva-academy] visit: ' . $e->getMessage());
    }
}

function external_passed_total(): int
{
    try {
        return (int)q('SELECT COUNT(*) FROM external_results WHERE passed = 1')->fetchColumn();
    } catch (Throwable $e) {
        return 0;
    }
}

// Первые данные, которые должны появиться на сайте вместе с обновлением (добавляются один раз)
function seed(): void
{
    if (setting('seed_event_nebulizer') === '') {
        // 20 ноября 2026, 14:30 по Тирасполю (UTC+2) = 12:30 UTC
        q('INSERT INTO events (title, speaker, description, place, link, starts_at, duration, capacity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
            'Небулайзер при лечении кашля и ОРВИ', 'Врач Рябчук Анна Сергеевна',
            'Когда небулайзер действительно помогает при кашле и ОРВИ, какие растворы можно использовать и как объяснить покупателю правила ингаляций.',
            '', '', '2026-11-20 12:30:00', 60, 0, now(),
        ]);
        set_setting('seed_event_nebulizer', '1');
    }
}

function external_results(int $uid): array
{
    $out = [];
    try {
        $rows = q('SELECT * FROM external_results WHERE user_id = ? ORDER BY taken_at DESC', [$uid])->fetchAll();
    } catch (Throwable $e) {
        return [];
    }
    foreach ($rows as $r) {
        $out[] = [
            'test' => $r['test'], 'score' => (float)$r['score'], 'correct' => (int)$r['correct'],
            'total' => (int)$r['total'], 'passed' => (bool)$r['passed'], 'attempts' => (int)$r['attempts'],
            'date' => $r['taken_at'] ? strtotime($r['taken_at'] . ' UTC') * 1000 : null, 'certNo' => $r['cert_no'],
        ];
    }
    return $out;
}

function setting(string $name, string $default = ''): string
{
    $v = q('SELECT value FROM settings WHERE name = ?', [$name])->fetchColumn();
    return $v === false ? $default : (string)$v;
}

// Безопасно при одновременных запросах: сначала обновляем, вставляем только если записи нет
function set_setting(string $name, string $value): void
{
    if (q('SELECT 1 FROM settings WHERE name = ?', [$name])->fetchColumn()) {
        q('UPDATE settings SET value = ? WHERE name = ?', [$value, $name]);
        return;
    }
    try {
        q('INSERT INTO settings (name, value) VALUES (?, ?)', [$name, $value]);
    } catch (PDOException $e) {
        q('UPDATE settings SET value = ? WHERE name = ?', [$value, $name]); // параллельный запрос успел вставить
    }
}

/* ── HTTP ── */

function json_out(array $data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function fail(int $status, string $code, string $message): void
{
    json_out(['error' => $code, 'message' => $message], $status);
}

function input(): array
{
    static $data = null;
    if ($data === null) {
        $data = json_decode(file_get_contents('php://input') ?: '[]', true);
        if (!is_array($data)) {
            $data = [];
        }
    }
    return $data;
}

// Убирает по краям пробелы, неразрывные пробелы и невидимые символы (часто прилетают при копировании из мессенджеров)
/* Русские буквы, похожие на латинские: логины и пароли латинские, а телефон часто в русской раскладке. */
function latin_lookalikes(string $s): string
{
    return strtr($s, ['а' => 'a', 'А' => 'A', 'в' => 'B', 'В' => 'B', 'е' => 'e', 'Е' => 'E', 'к' => 'k', 'К' => 'K',
        'м' => 'm', 'М' => 'M', 'н' => 'H', 'Н' => 'H', 'о' => 'o', 'О' => 'O', 'р' => 'p', 'Р' => 'P',
        'с' => 'c', 'С' => 'C', 'т' => 'T', 'Т' => 'T', 'у' => 'y', 'У' => 'Y', 'х' => 'x', 'Х' => 'X']);
}

function edge_trim(string $s): string
{
    return (string)preg_replace('/^[\s\x{00A0}\x{200B}-\x{200D}\x{2060}\x{FEFF}]+|[\s\x{00A0}\x{200B}-\x{200D}\x{2060}\x{FEFF}]+$/u', '', $s);
}

function str_in(string $key, int $max = 120): string
{
    $v = input()[$key] ?? '';
    return is_scalar($v) ? mb_substr(trim((string)$v), 0, $max) : '';
}

function client_ip(): string
{
    return substr($_SERVER['REMOTE_ADDR'] ?? '', 0, 45);
}

/* ── Сессия и доступ ── */

function start_session(): void
{
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    session_name('VIVAACADEMY');
    session_set_cookie_params([
        'lifetime' => 60 * 60 * 24 * 30,
        'path' => '/',
        'secure' => $https,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    session_start();
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(16));
    }
}

function check_csrf(): void
{
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!hash_equals($_SESSION['csrf'] ?? '', $sent)) {
        fail(403, 'csrf', 'Сессия устарела. Обновите страницу.');
    }
}

function current_user(): ?array
{
    if (empty($_SESSION['uid'])) {
        return null;
    }
    $u = q('SELECT * FROM users WHERE id = ? AND active = 1', [$_SESSION['uid']])->fetch();
    return $u ?: null;
}

function require_user(): array
{
    $u = current_user();
    if (!$u) {
        fail(401, 'auth', 'Войдите в личный кабинет.');
    }
    return $u;
}

function require_admin(): array
{
    $u = require_user();
    if ($u['role'] !== 'admin') {
        fail(403, 'forbidden', 'Доступно только администратору.');
    }
    return $u;
}

// Администратор или руководитель (руководитель только смотрит результаты)
// Администратор или помощник администратора (сотрудники, рейтинги, материалы, афиша)
function require_editor(): array
{
    $u = require_user();
    if ($u['role'] !== 'admin' && $u['role'] !== 'editor') {
        fail(403, 'forbidden', 'Доступно только администратору.');
    }
    return $u;
}

function require_viewer(): array
{
    $u = require_user();
    if (!in_array($u['role'], VIEWER_ROLES, true)) {
        fail(403, 'forbidden', 'Доступно только руководителям.');
    }
    return $u;
}

// Демо-доступ: интерфейс руководителя только для просмотра, ФИО и логины сотрудников скрыты
function demo_viewer(): bool
{
    static $d = null;
    if ($d === null) {
        $u = current_user();
        $d = $u !== null && is_demo($u);
    }
    return $d;
}

// Демо-доступы: «руководитель» (кабинет руководителя) и «заведующая» (сайт глазами заведующей) — только просмотр
function is_demo(array $u): bool
{
    return $u['role'] === 'demo' || $u['role'] === 'demo_head';
}

function demo_name($id): string
{
    return $id !== null ? 'Сотрудник №' . (int)$id : 'Сотрудник (нет в Академии)';
}

function public_user(array $u): array
{
    return [
        'id' => (int)$u['id'],
        'login' => $u['login'],
        'name' => $u['name'],
        'branch' => $u['branch'],
        'position' => $u['position'],
        'role' => $u['role'],
    ];
}

function valid_login(string $login): bool
{
    return (bool)preg_match('/^[\p{L}\p{N}._@+\-]{3,120}$/u', $login);
}

/* Пароль без похожих символов (нет I/l/1, O/0/o): его переписывают с бумажки. */
function make_password(int $len = 10): string
{
    $alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $pw = '';
    for ($i = 0; $i < $len; $i++) {
        $pw .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    return $pw;
}

function make_cert_id(string $courseId): string
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $rnd = '';
    for ($i = 0; $i < 6; $i++) {
        $rnd .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    return 'VA-' . strtoupper(substr($courseId, 0, 3)) . '-' . gmdate('Y') . '-' . $rnd;
}

/* ── Прогресс ── */

function user_progress(int $uid): array
{
    $lessons = [];
    foreach (q('SELECT course_id, lesson_idx FROM lesson_progress WHERE user_id = ?', [$uid]) as $r) {
        $lessons[$r['course_id']][] = (int)$r['lesson_idx'];
    }
    $quiz = [];
    foreach (q('SELECT * FROM quiz_results WHERE user_id = ?', [$uid]) as $r) {
        $quiz[$r['course_id']] = [
            'best' => (float)$r['best'],
            'attempts' => (int)$r['attempts'],
            'passedAt' => $r['passed_at'] ? strtotime($r['passed_at'] . ' UTC') * 1000 : null,
            'certId' => $r['cert_id'],
        ];
    }
    return ['lessons' => (object)$lessons, 'quiz' => (object)$quiz, 'external' => external_results($uid)];
}

/* ── Рейтинг ── */

// Рейтинг сотрудников по тестам: за каждый сданный курс — его лучший результат в процентах.
// Тест, сданный до запуска Академии, засчитывается за свой курс (по названию из импорта),
// а тест, для которого курса в Академии нет, — отдельно, как ещё один сданный тест.
function rating(): array
{
    $best = []; // user_id → course_id → доля 0..1
    $tries = []; // user_id → course_id → попыток (при равных баллах выше тот, кто сдал с меньшего числа попыток)
    $headsOnly = heads_course_ids();
    foreach (q('SELECT user_id, course_id, best, attempts FROM quiz_results WHERE passed_at IS NOT NULL') as $r) {
        if (isset($headsOnly[$r['course_id']])) {
            continue; // курсы для заведующих в общий рейтинг не входят
        }
        $best[$r['user_id']][$r['course_id']] = (float)$r['best'];
        $tries[$r['user_id']][$r['course_id']] = max(1, (int)$r['attempts']);
    }
    $byLegacy = [];
    foreach (courses() as $cid => $c) {
        if (!empty($c['legacy'])) {
            $byLegacy[$c['legacy']] = $cid;
        }
    }
    try {
        $ext = q('SELECT user_id, test, score, attempts FROM external_results WHERE passed = 1')->fetchAll();
    } catch (Throwable $e) {
        $ext = [];
    }
    foreach ($ext as $r) {
        // Тест без курса в Академии (ICON SKIN, ARAVIA…) засчитывается в рейтинг отдельной строкой
        $cid = $byLegacy[$r['test']] ?? 'ext:' . $r['test'];
        if ($cid !== null) {
            $v = min(1.0, (float)$r['score'] / 100);
            if ($v > ($best[$r['user_id']][$cid] ?? 0)) {
                $best[$r['user_id']][$cid] = $v;
                $tries[$r['user_id']][$cid] = max(1, (int)$r['attempts']);
            }
        }
    }
    $rows = [];
    foreach (q("SELECT id, name, branch, role FROM users WHERE role IN ('user', 'head', 'consultant') AND active = 1") as $u) {
        $list = $best[$u['id']] ?? [];
        if (!$list) {
            continue;
        }
        $sum = array_sum($list);
        $rows[] = [
            'id' => (int)$u['id'], 'name' => $u['name'], 'branch' => $u['branch'], 'cons' => $u['role'] === 'consultant',
            'passed' => count($list), 'avg' => (int)round($sum / count($list) * 100), 'points' => (int)round($sum * 100),
            'attempts' => array_sum($tries[$u['id']] ?? []),
        ];
    }
    usort($rows, function ($a, $b) {
        return [$b['points'], $a['attempts'], $a['name']] <=> [$a['points'], $b['attempts'], $b['name']];
    });
    // Равные баллы и попытки — одно место на всех
    foreach ($rows as $i => &$r) {
        $prev = $rows[$i - 1] ?? null;
        $r['place'] = $prev && $prev['points'] === $r['points'] && $prev['attempts'] === $r['attempts'] ? $prev['place'] : $i + 1;
    }
    unset($r);
    return $rows;
}

/* ── Учебные материалы ── */

// Файлы материалов хранятся в базе (таблица material_chunks): хостингу не нужны права записи на диск,
// а файлы попадают в резервную копию вместе с базой. materials.file — ключ загрузки.
function put_chunk(string $upload, int $idx, string $data): void
{
    $st = db()->prepare('INSERT INTO material_chunks (upload, idx, data, created_at) VALUES (?, ?, ?, ?)');
    $st->bindValue(1, $upload);
    $st->bindValue(2, $idx, PDO::PARAM_INT);
    $st->bindValue(3, $data, PDO::PARAM_LOB);
    $st->bindValue(4, now());
    $st->execute();
}

function chunk_data($v): string
{
    return is_resource($v) ? (string)stream_get_contents($v) : (string)$v;
}

// Тип файла материала по расширению исходного имени: pdf, pptx (pptx/ppsx/potx) или ppt (ppt/pps)
function material_type(string $name): string
{
    $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
    if (in_array($ext, ['pptx', 'ppsx', 'potx'], true)) {
        return 'pptx';
    }
    if (in_array($ext, ['mp4', 'm4v', 'mov', 'webm'], true)) {
        return 'video';
    }
    return in_array($ext, ['ppt', 'pps'], true) ? 'ppt' : 'pdf';
}

// Сигнатура начала файла: PDF, ZIP (pptx) или OLE (старый ppt)
function material_magic(string $data): string
{
    if (substr($data, 0, 5) === '%PDF-') {
        return 'pdf';
    }
    if (substr($data, 0, 4) === "PK\x03\x04") {
        return 'pptx';
    }
    // MP4 и MOV: атом ftyp (или moov/mdat/wide/free в старых MOV) по смещению 4; WebM: сигнатура EBML
    if (in_array(substr($data, 4, 4), ['ftyp', 'moov', 'mdat', 'wide', 'free'], true) || substr($data, 0, 4) === "\x1A\x45\xDF\xA3") {
        return 'video';
    }
    return substr($data, 0, 8) === "\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1" ? 'ppt' : '';
}

// Ключ для конвертера презентаций (GitHub Actions). Файл api/conv_key.php создаёт выкладка;
// ключ выводится из секрета выкладки, поэтому отдельно настраивать ничего не нужно.
function conv_key_ok(): bool
{
    $f = __DIR__ . '/conv_key.php';
    $key = is_file($f) ? (string)(include $f) : '';
    $got = (string)($_SERVER['HTTP_X_CONV_KEY'] ?? '');
    return strlen($key) >= 32 && hash_equals($key, $got);
}

const CHUNK_SIZE = 524288; // 512 КБ — размер части при загрузке (js/app.js, tools/convert-materials.py)

// Отдать файл из частей в базе — по одной части за раз, не держа весь файл в памяти.
// $from/$to — диапазон байтов (включительно) для перемотки видео; части загружаются по CHUNK_SIZE.
function stream_upload(string $upload, int $from = 0, int $to = -1): void
{
    $i = intdiv($from, CHUNK_SIZE);
    $skip = $from - $i * CHUNK_SIZE;
    $left = $to < 0 ? PHP_INT_MAX : $to - $from + 1;
    for (; $left > 0; $i++) {
        $v = q('SELECT data FROM material_chunks WHERE upload = ? AND idx = ?', [$upload, $i])->fetchColumn();
        if ($v === false) {
            break;
        }
        $part = chunk_data($v);
        if ($skip) {
            $part = substr($part, $skip);
            $skip = 0;
        }
        if (strlen($part) > $left) {
            $part = substr($part, 0, $left);
        }
        $left -= strlen($part);
        echo $part;
        flush();
        if (connection_aborted()) {
            break;
        }
    }
}

function is_ppt(string $type): bool
{
    return $type === 'pptx' || $type === 'ppt';
}

function upload_size(string $upload): int
{
    $size = 0;
    foreach (q('SELECT data FROM material_chunks WHERE upload = ?', [$upload]) as $r) {
        $size += strlen(chunk_data($r['data']));
    }
    return $size;
}

// Ссылка на видео (Google Диск, YouTube и др.): только https, без пробелов и кавычек
function video_link(string $url): string
{
    $url = trim($url);
    if (!preg_match('~^https://[^\s"\'<>]+$~i', $url) || strlen($url) > 500) {
        return '';
    }
    return $url;
}

function material_row(array $r): array
{
    $link = (string)($r['link'] ?? '');
    $type = $link !== '' ? 'video' : material_type((string)$r['original_name']);
    return [
        'type' => $type,
        'link' => $link,
        // Для PowerPoint: есть ли готовая PDF-копия для просмотра и идёт ли ещё её подготовка
        'pdf' => is_ppt($type) && !empty($r['pdf']),
        'pdfSize' => (int)($r['pdf_size'] ?? 0),
        'converting' => is_ppt($type) && empty($r['pdf']) && (int)($r['conv_tries'] ?? 0) < 3,
        'id' => (int)$r['id'], 'title' => $r['title'], 'brand' => $r['brand'], 'category' => $r['category'],
        'description' => (string)$r['description'], 'course' => $r['course_id'], 'size' => (int)$r['size'],
        'added' => strtotime($r['created_at'] . ' UTC') * 1000,
    ];
}

// ─── Рейтинг продаж по акциям ───
function sales_norm(string $s): string
{
    $s = mb_strtolower(str_replace(['ё', 'Ё'], 'е', $s));
    return trim(preg_replace('/[^\p{L}\p{N}]+/u', ' ', $s));
}

// Ключ имени без учёта порядка слов: «Швец Инна» и «Инна Швец» совпадают
function sales_name_key(array $words): string
{
    sort($words);
    return implode(' ', $words);
}

// Привязка строк файла к сотрудникам: по логину, затем по ФИО (полностью или по фамилии и имени, в любом порядке), при совпадениях — по аптеке
function sales_matcher(): callable
{
    $byLogin = [];
    $byName = [];
    $byShort = [];
    foreach (q('SELECT id, login, name, branch FROM users WHERE active = 1') as $u) {
        $byLogin[mb_strtolower(trim($u['login']))] = (int)$u['id'];
        $n = sales_norm($u['name']);
        if ($n === '') {
            continue;
        }
        $w = explode(' ', $n);
        $byName[sales_name_key($w)][] = $u;
        if (count($w) >= 2) {
            // «Фамилия Имя» из «Фамилия Имя Отчество» и «Имя Фамилия» — оба варианта первых двух слов
            $byShort[sales_name_key([$w[0], $w[1]])][] = $u;
        }
    }
    $pick = function (array $list, string $branch) {
        if (count($list) === 1) {
            return (int)$list[0]['id'];
        }
        $b = sales_norm($branch);
        foreach ($list as $u) {
            if ($b !== '' && sales_norm($u['branch']) === $b) {
                return (int)$u['id'];
            }
        }
        // Адрес в файле записан иначе («Аптека № 2, г. Тирасполь, …» и «Аптека №2») — сверяем номер аптеки
        $want = $b !== '' ? pharm_group_keys($branch) : [];
        $hit = array_values(array_filter($list, function ($u) use ($want) {
            return $want && array_intersect(pharm_group_keys((string)$u['branch']), $want);
        }));
        if (count($hit) === 1) {
            return (int)$hit[0]['id'];
        }
        return null; // однофамильцы без аптеки — не угадываем
    };
    return function (string $login, string $name, string $branch) use ($byLogin, $byName, $byShort, $pick) {
        $l = mb_strtolower(trim($login));
        if ($l !== '' && isset($byLogin[$l])) {
            return $byLogin[$l];
        }
        $n = sales_norm($name);
        if ($n === '') {
            return null;
        }
        $w = explode(' ', $n);
        $full = sales_name_key($w);
        if (isset($byName[$full])) {
            return $pick($byName[$full], $branch);
        }
        if (count($w) >= 2) {
            $short = sales_name_key([$w[0], $w[1]]);
            if (isset($byShort[$short])) {
                return $pick($byShort[$short], $branch);
            }
            if (isset($byName[$short])) {
                return $pick($byName[$short], $branch); // в Академии «Фамилия Имя», в отчёте с отчеством
            }
        }
        return null;
    };
}

// Сводка периода: участники по убыванию показателя (сумма, если она есть в файле, иначе количество)
function sales_board(int $periodId): array
{
    $period = q('SELECT * FROM sales_periods WHERE id = ?', [$periodId])->fetch();
    if (!$period) {
        return [null, [], []];
    }
    $users = [];
    foreach (q('SELECT id, name, branch FROM users') as $u) {
        $users[(int)$u['id']] = $u;
    }
    $people = [];
    $promos = [];
    foreach (q('SELECT * FROM sales_rows WHERE period_id = ?', [$periodId]) as $r) {
        $uid = $r['user_id'] !== null ? (int)$r['user_id'] : null;
        $key = $uid !== null ? 'u' . $uid : 'n' . sales_norm($r['name']) . '|' . sales_norm($r['branch']);
        if (!isset($people[$key])) {
            $u = $uid !== null ? ($users[$uid] ?? null) : null;
            $people[$key] = ['userId' => $uid, 'name' => $u ? $u['name'] : $r['name'],
                             'branch' => $r['branch'] !== '' ? $r['branch'] : ($u ? (string)$u['branch'] : ''),
                             'qty' => 0.0, 'amount' => 0.0, 'promos' => []];
        }
        $p = &$people[$key];
        $p['qty'] += (float)$r['qty'];
        $p['amount'] += (float)$r['amount'];
        $promo = $r['promo'] !== '' ? $r['promo'] : 'Без названия акции';
        if (!isset($p['promos'][$promo])) {
            $p['promos'][$promo] = ['promo' => $promo, 'qty' => 0.0, 'amount' => 0.0];
        }
        $p['promos'][$promo]['qty'] += (float)$r['qty'];
        $p['promos'][$promo]['amount'] += (float)$r['amount'];
        unset($p);
        if (!isset($promos[$promo])) {
            $promos[$promo] = ['promo' => $promo, 'qty' => 0.0, 'amount' => 0.0, 'people' => []];
        }
        $promos[$promo]['qty'] += (float)$r['qty'];
        $promos[$promo]['amount'] += (float)$r['amount'];
        $promos[$promo]['people'][$key] = ($promos[$promo]['people'][$key] ?? 0) + (float)($period['metric'] === 'amount' ? $r['amount'] : $r['qty']);
    }
    $metric = $period['metric'];
    $list = array_values(array_filter($people, function ($p) { return $p['qty'] > 0 || $p['amount'] > 0; }));
    usort($list, function ($a, $b) use ($metric) {
        return [$b[$metric], $b['qty'], $a['name']] <=> [$a[$metric], $a['qty'], $b['name']];
    });
    $place = 0;
    $prev = null;
    foreach ($list as $i => &$p) {
        if ($prev === null || $p[$metric] < $prev) {
            $place = $i + 1;
            $prev = $p[$metric];
        }
        $p['place'] = $place;
        $p['value'] = $p[$metric];
        $p['promos'] = array_values($p['promos']);
        usort($p['promos'], function ($a, $b) use ($metric) { return $b[$metric] <=> $a[$metric]; });
    }
    unset($p);
    foreach ($promos as &$pr) {
        arsort($pr['people']);
        $leaderKey = array_key_first($pr['people']);
        $pr['leader'] = $leaderKey !== null && isset($people[$leaderKey]) ? $people[$leaderKey]['name'] : '';
        $pr['participants'] = count(array_filter($pr['people'], function ($v) { return $v > 0; }));
        unset($pr['people']);
    }
    unset($pr);
    $promos = array_values($promos);
    usort($promos, function ($a, $b) use ($metric) { return $b[$metric] <=> $a[$metric]; });
    return [$period, $list, $promos];
}

// ─── Рейтинг аптек по выполнению плана акций (бланк руководства) ───
// Ключ аптеки по названию: «Аптека № 7, г. Тирасполь…» → a7, «Фп №55, …» / «ФП №55» → fp55
function pharm_key(string $s): string
{
    $s = mb_strtolower(str_replace(['ё', 'Ё'], 'е', $s));
    if (preg_match('/(аптек\w*|ф\.?\s*п\.?|фармпункт\w*|аптечн\w*\s+пункт\w*)\s*№?\s*(\d+)/u', $s, $m)) {
        return (preg_match('/^апте/u', $m[1]) ? 'a' : 'fp') . (int)$m[2];
    }
    return '';
}

// Расчёт по правилам отчёта руководства: план группы = план на фармацевта × фармацевтов аптеки;
// «по количеству» = Σ min(факт; план) / Σ план; итоговый % = среднее min(факт/план; 100%) по группам;
// бренд: «по ассортименту» = среднее зачётных процентов групп бренда по всем аптекам, оценка = минимум из двух.
function sales_pharm_report(array $d): array
{
    $pharm = $d['pharmacies'] ?? [];
    $groups = $d['groups'] ?? [];
    $n = count($pharm);
    $list = [];
    foreach ($pharm as $k => $p) {
        $cnt = (float)($p['pharmacists'] ?? 0);
        $plan = $fact = $cred = 0.0;
        $pcts = [];
        $gl = [];
        foreach ($groups as $g) {
            $gp = (float)$g['plan1'] * $cnt;
            $gf = (float)($g['fact'][$k] ?? 0);
            $plan += $gp;
            $fact += $gf;
            $cred += min($gf, $gp);
            if ($gp > 0) {
                $pcts[] = min($gf / $gp, 1);
            }
            $gl[] = ['name' => $g['name'], 'brand' => $g['brand'] ?? '', 'plan' => round($gp, 3), 'fact' => round($gf, 3), 'pct' => $gp > 0 ? round($gf / $gp, 4) : null];
        }
        $name = trim((string)$p['name']);
        $parts = explode(',', $name, 2);
        $list[] = ['idx' => $k, 'name' => $name, 'short' => trim($parts[0]), 'address' => trim($parts[1] ?? ''), 'key' => pharm_key($name), 'pharmacists' => $cnt,
                   'plan' => round($plan, 3), 'fact' => round($fact, 3), 'pctOver' => $plan > 0 ? round($fact / $plan, 4) : 0,
                   'pctQty' => $plan > 0 ? round($cred / $plan, 4) : 0, 'pctAvg' => $pcts ? round(array_sum($pcts) / count($pcts), 4) : 0, 'groups' => $gl];
    }
    usort($list, function ($a, $b) { return [$b['pctAvg'], $b['pctQty'], $a['name']] <=> [$a['pctAvg'], $a['pctQty'], $b['name']]; });
    $place = 0;
    $prev = null;
    foreach ($list as $i => &$p) {
        if ($prev === null || $p['pctAvg'] < $prev) {
            $place = $i + 1;
            $prev = $p['pctAvg'];
        }
        $p['place'] = $place;
    }
    unset($p);
    $totalPh = array_sum(array_map(function ($p) { return (float)($p['pharmacists'] ?? 0); }, $pharm));
    $brands = [];
    $positions = [];
    foreach ($groups as $g) {
        $b = (string)($g['brand'] ?? '');
        $gfact = 0.0;
        if (!isset($brands[$b])) {
            $brands[$b] = ['brand' => $b, 'plan' => 0.0, 'fact' => 0.0, 'credited' => 0.0, 'pcts' => [], 'groups' => 0];
        }
        $brands[$b]['groups']++;
        foreach ($pharm as $k => $p) {
            $gp = (float)$g['plan1'] * (float)($p['pharmacists'] ?? 0);
            $gf = (float)($g['fact'][$k] ?? 0);
            $gfact += $gf;
            $brands[$b]['credited'] += min($gf, $gp);
            if ($gp > 0) {
                $brands[$b]['pcts'][] = min($gf / $gp, 1);
            }
        }
        $gplan = (float)$g['plan1'] * $totalPh;
        $brands[$b]['plan'] += $gplan;
        $brands[$b]['fact'] += $gfact;
        $pct = $gplan > 0 ? $gfact / $gplan : 0;
        $positions[] = ['brand' => $b, 'name' => $g['name'], 'plan1' => (float)$g['plan1'], 'plan' => round($gplan, 3), 'fact' => round($gfact, 3), 'pct' => round($pct, 4),
                        'zone' => $pct >= 0.5 ? 'top' : ($pct >= 0.3 ? 'mid' : 'low')];
    }
    $brands = array_values(array_map(function ($b) {
        $q = $b['plan'] > 0 ? $b['credited'] / $b['plan'] : 0;
        $a = $b['pcts'] ? array_sum($b['pcts']) / count($b['pcts']) : 0;
        return ['brand' => $b['brand'], 'plan' => round($b['plan'], 3), 'fact' => round($b['fact'], 3), 'credited' => round($b['credited'], 3),
                'pctQty' => round($q, 4), 'pctAssort' => round($a, 4), 'score' => round(min($q, $a), 4), 'groups' => $b['groups']];
    }, $brands));
    usort($brands, function ($a, $b) { return $b['score'] <=> $a['score']; });
    usort($positions, function ($a, $b) { return $b['pct'] <=> $a['pct']; });
    return ['pharmacies' => $list, 'brands' => $brands, 'positions' => $positions, 'groupsCount' => count($groups), 'pharmacists' => $totalPh];
}

// Ключ аптеки для группировки сотрудников: номер аптеки/ФП, иначе название как есть
function pharm_group_key(string $branch): string
{
    $k = pharm_key($branch);
    return $k !== '' ? $k : (sales_norm($branch) !== '' ? 'n' . sales_norm($branch) : '');
}

// Все аптеки из поля «Аптека»: у заведующей по совмещению там может быть «Аптека №7; Аптека №14»
function pharm_group_keys(string $branch): array
{
    $s = mb_strtolower(str_replace(['ё', 'Ё'], 'е', $branch));
    $keys = [];
    if (preg_match_all('/(аптек\w*|ф\.?\s*п\.?|фармпункт\w*|аптечн\w*\s+пункт\w*)\s*№?\s*(\d+)/u', $s, $m, PREG_SET_ORDER)) {
        foreach ($m as $x) {
            $keys[] = (preg_match('/^апте/u', $x[1]) ? 'a' : 'fp') . (int)$x[2];
        }
    }
    if (!$keys && pharm_group_key($branch) !== '') {
        $keys[] = pharm_group_key($branch);
    }
    return array_values(array_unique($keys));
}

// Слова ФИО без регистра и «ё»: «Иванова  Анна Петровна » → ['иванова', 'анна', 'петровна']
function name_words(string $name): array
{
    return preg_split('/[^\p{L}]+/u', mb_strtolower(str_replace(['ё', 'Ё'], 'е', $name)), -1, PREG_SPLIT_NO_EMPTY);
}

// Ключ ФИО для сверки со списком: «фамилия имя» без регистра и «ё»
function person_key(string $name): string
{
    $w = preg_split('/[^\p{L}]+/u', mb_strtolower(str_replace(['ё', 'Ё'], 'е', $name)), -1, PREG_SPLIT_NO_EMPTY);
    return count($w) >= 2 ? $w[0] . ' ' . $w[1] : '';
}

function translit_ru(string $s): string
{
    $map = ['а' => 'a', 'б' => 'b', 'в' => 'v', 'г' => 'g', 'д' => 'd', 'е' => 'e', 'ё' => 'e', 'ж' => 'zh', 'з' => 'z', 'и' => 'i', 'й' => 'y',
            'к' => 'k', 'л' => 'l', 'м' => 'm', 'н' => 'n', 'о' => 'o', 'п' => 'p', 'р' => 'r', 'с' => 's', 'т' => 't', 'у' => 'u', 'ф' => 'f',
            'х' => 'kh', 'ц' => 'ts', 'ч' => 'ch', 'ш' => 'sh', 'щ' => 'sch', 'ъ' => '', 'ы' => 'y', 'ь' => '', 'э' => 'e', 'ю' => 'yu', 'я' => 'ya'];
    return preg_replace('/[^a-z0-9]+/', '', strtr(mb_strtolower($s), $map));
}

// Бланк по продавцам: колонки — сотрудники (ФИО), план на 1 фармацевта у каждого свой.
// Продавцы считаются по тем же правилам, что и аптеки; аптека = сумма её продавцов (план × число продавцов).
function plan_excluded(array $u): bool
{
    return $u['role'] === 'consultant' || ($u['role'] === 'head' && empty($u['plan_rating']));
}

// Готовые проценты от маркетинга: % аптеки и % каждого сотрудника — сайт только ранжирует и показывает
function sales_pct_report(array $d): array
{
    $match = sales_matcher();
    $users = [];
    foreach (q('SELECT * FROM users') as $u) {
        $users[(int)$u['id']] = $u;
    }
    $rank = function (array $list): array {
        usort($list, function ($a, $b) { return [$b['pctAvg'], $a['name']] <=> [$a['pctAvg'], $b['name']]; });
        $place = 0;
        $prev = null;
        foreach ($list as $i => &$x) {
            if ($prev === null || $x['pctAvg'] < $prev) {
                $place = $i + 1;
                $prev = $x['pctAvg'];
            }
            $x['place'] = $place;
        }
        unset($x);
        return $list;
    };
    $sellers = [];
    $excluded = [];
    $perPharm = [];
    foreach ((array)($d['people'] ?? []) as $p) {
        $name = trim((string)($p['name'] ?? ''));
        $branch = trim((string)($p['branch'] ?? ''));
        $uid = $match('', $name, $branch);
        if (empty($d['all']) && $uid !== null && isset($users[$uid]) && plan_excluded($users[$uid])) {
            $excluded[] = ['name' => $name, 'branch' => $branch, 'role' => $users[$uid]['role']];
            continue;
        }
        if ($branch === '' && $uid !== null && isset($users[$uid])) {
            $branch = trim((string)$users[$uid]['branch']);
        }
        $k = pharm_group_key($branch);
        if ($k !== '') {
            $perPharm[$k] = ($perPharm[$k] ?? 0) + 1;
        }
        $sellers[] = ['name' => $name, 'branch' => $branch, 'userId' => $uid, 'pctAvg' => (float)($p['pct'] ?? 0),
                      'plan' => null, 'fact' => null, 'pctQty' => null, 'pctOver' => null, 'done' => null, 'groups' => []];
    }
    $ph = [];
    foreach ((array)($d['pharmacies'] ?? []) as $p) {
        $name = trim((string)($p['name'] ?? ''));
        $parts = explode(',', $name, 2);
        $key = pharm_group_key($name);
        $ph[] = ['name' => $name, 'short' => trim($parts[0]), 'address' => trim($parts[1] ?? ''), 'key' => $key, 'idx' => 0,
                 'pharmacists' => !empty($p['n']) ? (int)$p['n'] : ($perPharm[$key] ?? 0), 'plan' => null, 'fact' => null, 'pctQty' => null, 'pctAvg' => (float)($p['pct'] ?? 0), 'groups' => []];
    }
    return [
        'sellers' => $rank($sellers), 'pharmacies' => $rank($ph), 'excluded' => $excluded,
        'noBranch' => count(array_filter($sellers, function ($x) { return $x['branch'] === ''; })),
        'brands' => [], 'positions' => [], 'groupsCount' => 0, 'pharmacists' => count($sellers),
    ];
}

function sales_plan_people(array $d): array
{
    $people = array_values($d['people'] ?? []);
    $groups = $d['groups'] ?? [];
    $match = sales_matcher();
    $users = [];
    foreach (q('SELECT * FROM users') as $u) {
        $users[(int)$u['id']] = $u;
    }
    // Консультанты в рейтинге выполнения плана не участвуют; заведующие — только отмеченные руководителем
    $info = [];
    $keep = [];
    $excluded = [];
    foreach ($people as $k => $p) {
        $name = trim((string)($p['name'] ?? ''));
        $branch = trim((string)($p['branch'] ?? ''));
        $uid = $match('', $name, $branch);
        if (empty($d['all']) && $uid !== null && isset($users[$uid]) && plan_excluded($users[$uid])) {
            $excluded[] = ['name' => $name, 'branch' => $branch, 'role' => $users[$uid]['role']];
            continue;
        }
        if ($branch === '' && $uid !== null && isset($users[$uid])) {
            $branch = trim((string)$users[$uid]['branch']);
        }
        $keep[] = $k;
        $info[] = ['name' => $name, 'branch' => $branch, 'userId' => $uid];
    }
    $people = array_map(function ($k) use ($people) { return $people[$k]; }, $keep);
    $groups = array_map(function ($g) use ($keep) {
        $g['fact'] = array_map(function ($k) use ($g) { return (float)($g['fact'][$k] ?? 0); }, $keep);
        return $g;
    }, $groups);
    $pr = sales_pharm_report(['pharmacies' => array_map(function ($p) { return ['name' => str_replace(',', ' ', $p['name']), 'pharmacists' => 1]; }, $info), 'groups' => $groups]);
    $sellers = [];
    foreach ($pr['pharmacies'] as $x) {
        $i = $info[$x['idx']];
        $sellers[] = ['place' => $x['place'], 'name' => $i['name'], 'branch' => $i['branch'], 'userId' => $i['userId'],
                      'plan' => $x['plan'], 'fact' => $x['fact'], 'pctOver' => $x['pctOver'], 'pctQty' => $x['pctQty'], 'pctAvg' => $x['pctAvg'],
                      'done' => count(array_filter($x['groups'], function ($g) { return $g['pct'] !== null && $g['pct'] >= 1; })), 'groups' => $x['groups']];
    }
    // Аптеки: складываем продавцов с одинаковой аптекой
    $ph = [];
    foreach ($info as $k => $i) {
        $key = pharm_group_key($i['branch']);
        if ($key === '') {
            continue;
        }
        if (!isset($ph[$key])) {
            $ph[$key] = ['name' => $i['branch'], 'cols' => []];
        }
        $ph[$key]['cols'][] = $k;
    }
    $ph = array_values($ph);
    $gs = [];
    foreach ($groups as $g) {
        $f = [];
        foreach ($ph as $x) {
            $sum = 0.0;
            foreach ($x['cols'] as $c) {
                $sum += (float)($g['fact'][$c] ?? 0);
            }
            $f[] = $sum;
        }
        $gs[] = ['fact' => $f] + $g;
    }
    $ar = $ph ? sales_pharm_report(['pharmacies' => array_map(function ($x) { return ['name' => $x['name'], 'pharmacists' => count($x['cols'])]; }, $ph), 'groups' => $gs]) : null;
    foreach ($ar ? $ar['pharmacies'] : [] as $j => $x) {
        $ar['pharmacies'][$j]['key'] = pharm_group_key($ph[$x['idx']]['name']);
    }
    return [
        'sellers' => $sellers,
        'noBranch' => count(array_filter($info, function ($i) { return $i['branch'] === ''; })),
        'pharmacies' => $ar ? $ar['pharmacies'] : [],
        // Бренды и позиции — по всей сети продавцов
        'brands' => $pr['brands'], 'positions' => $pr['positions'], 'groupsCount' => $pr['groupsCount'], 'pharmacists' => count($people),
        'excluded' => $excluded,
    ];
}

// Таблица продаж по сотрудникам (без плана): аптека = сумма продаж её сотрудников
function sales_people_pharm(array $list, string $metric): array
{
    $ph = [];
    foreach ($list as $p) {
        $key = pharm_group_key((string)$p['branch']);
        if ($key === '') {
            continue;
        }
        if (!isset($ph[$key])) {
            $ph[$key] = ['key' => $key, 'name' => (string)$p['branch'], 'people' => 0, 'qty' => 0.0, 'amount' => 0.0];
        }
        $ph[$key]['people']++;
        $ph[$key]['qty'] += (float)$p['qty'];
        $ph[$key]['amount'] += (float)$p['amount'];
    }
    $ph = array_values($ph);
    usort($ph, function ($a, $b) use ($metric) { return [$b[$metric], $a['name']] <=> [$a[$metric], $b['name']]; });
    $place = 0;
    $prev = null;
    foreach ($ph as $i => &$x) {
        if ($prev === null || $x[$metric] < $prev) {
            $place = $i + 1;
            $prev = $x[$metric];
        }
        $x['place'] = $place;
        $x['qty'] = round($x['qty'], 2);
        $x['amount'] = round($x['amount'], 2);
    }
    unset($x);
    return $ph;
}

// Строки сотрудников с уроками, тестами и тестами до запуска Академии — для кабинета руководителя и «Моей аптеки»
function staff_rows(array $userRows, array $viewer): array
{
    $ids = array_map(function ($r) { return (int)$r['id']; }, $userRows);
    if (!$ids) {
        return [];
    }
    $in = implode(',', $ids);
    $lessons = [];
    foreach (q("SELECT user_id, course_id, COUNT(*) AS n FROM lesson_progress WHERE user_id IN ($in) GROUP BY user_id, course_id") as $r) {
        $lessons[$r['user_id']][$r['course_id']] = (int)$r['n'];
    }
    $quiz = [];
    foreach (q("SELECT user_id, course_id, best, attempts, passed_at, cert_id FROM quiz_results WHERE user_id IN ($in)") as $r) {
        $quiz[$r['user_id']][$r['course_id']] = [
            'best' => (float)$r['best'],
            'attempts' => (int)$r['attempts'],
            'passed' => $r['passed_at'] !== null,
            'passedAt' => $r['passed_at'] ? strtotime($r['passed_at'] . ' UTC') * 1000 : null,
            'certId' => $r['cert_id'],
        ];
    }
    $ext = [];
    try {
        $extRows = q("SELECT user_id, test, score, passed, taken_at, attempts FROM external_results WHERE user_id IN ($in)")->fetchAll();
    } catch (Throwable $e) {
        $extRows = [];
    }
    foreach ($extRows as $r) {
        $ext[$r['user_id']][] = [
            'test' => $r['test'], 'score' => (float)$r['score'], 'passed' => (bool)$r['passed'],
            'attempts' => (int)$r['attempts'], 'date' => $r['taken_at'],
        ];
    }
    $users = [];
    foreach ($userRows as $r) {
        if (is_demo($viewer) && (int)$r['id'] !== (int)$viewer['id']) {
            $r['name'] = demo_name((int)$r['id']);
            $r['login'] = '—';
        }
        $users[] = public_user($r) + [
            'active' => (bool)$r['active'],
            'createdAt' => $r['created_at'],
            'lastLogin' => $r['last_login'],
            'archivedAt' => !empty($r['archived_at']) ? $r['archived_at'] : null,
            'archiveReason' => (string)($r['archive_reason'] ?? ''),
            'planRating' => !empty($r['plan_rating']),
            'loginFails' => (int)($r['fail_count'] ?? 0),
            'lastFailAt' => $r['last_fail_at'] ?? null,
            'lessons' => (object)($lessons[$r['id']] ?? []),
            'quiz' => (object)($quiz[$r['id']] ?? []),
            'external' => $ext[$r['id']] ?? [],
        ];
    }
    return $users;
}

// Роли сотрудников аптек: фармацевт и заведующая (у заведующей ещё «Моя аптека» и обучение для заведующих)
const STAFF_ROLES = ['user', 'head', 'consultant'];
// Видят кабинет руководителя и обзор сети: администратор, собственник, руководитель (просмотр), демо-доступ
const VIEWER_ROLES = ['admin', 'editor', 'owner', 'manager', 'demo'];
function is_staff(array $u): bool
{
    return in_array($u['role'], STAFF_ROLES, true);
}

// Курсы вкладки «Информация для заведующих» — не входят в общий прогресс и рейтинг фармацевтов
function heads_course_ids(): array
{
    $out = [];
    foreach (courses() as $cid => $c) {
        if (!empty($c['heads']) || !empty($c['cons']) || !empty($c['newb'])) { // и курсы для консультантов и новых фармацевтов
            $out[$cid] = true;
        }
    }
    return $out;
}

