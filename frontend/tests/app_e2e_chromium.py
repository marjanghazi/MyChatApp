"""Real two-session QuantX application E2E using Selenium and system Chromium.

Run against FastAPI serving the built frontend and an isolated PostgreSQL DB.
Each user gets a separate Chromium profile and browser process. Accounts use
reserved ``example.invalid`` email addresses and synthetic phone numbers.
"""

from __future__ import annotations

import base64
import csv
import io
import json
import math
import os
import platform as platform_info
import re
import tempfile
import time
import urllib.request
from pathlib import Path
from uuid import uuid4

import psycopg2
from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait


ROOT = Path(__file__).resolve().parents[2]
BASE_URL = os.getenv('QUANTX_BASE_URL', 'http://127.0.0.1:4001').rstrip('/')
DATABASE_URL = os.environ['QUANTX_TEST_DATABASE_URL']
CHROMIUM = os.getenv('QUANTX_CHROMIUM', '/usr/bin/chromium')
CHROMEDRIVER = os.getenv('QUANTX_CHROMEDRIVER', '/usr/bin/chromedriver')
EVIDENCE_DIR = Path(os.getenv('QUANTX_EVIDENCE_DIR', str(ROOT / 'docs' / 'evidence')))
BENCHMARK_DIR = Path(os.getenv('QUANTX_BENCHMARK_DIR', str(ROOT / 'docs' / 'benchmarks')))
PASSWORD = 'temporary-test-password'
TIMEOUT = 90


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def make_test_pdf() -> bytes:
    """Create a small valid PDF so the attachment exercise uses a real document."""
    stream = (b'BT /F1 14 Tf 72 720 Td (QuantX encrypted attachment test) Tj ET\n'
              + b'% Attachment integrity test padding\n' * 40)
    objects = [
        b'<< /Type /Catalog /Pages 2 0 R >>',
        b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] '
        b'/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        b'<< /Length ' + str(len(stream)).encode('ascii') + b' >>\nstream\n' + stream + b'endstream',
    ]
    result = bytearray(b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
    offsets = [0]
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(result))
        result.extend(f'{index} 0 obj\n'.encode('ascii') + obj + b'\nendobj\n')
    xref_offset = len(result)
    result.extend(f'xref\n0 {len(offsets)}\n'.encode('ascii'))
    result.extend(b'0000000000 65535 f \n')
    for offset in offsets[1:]:
        result.extend(f'{offset:010d} 00000 n \n'.encode('ascii'))
    result.extend(f'trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\n'
                  f'startxref\n{xref_offset}\n%%EOF\n'.encode('ascii'))
    pdf = bytes(result)
    check(pdf.startswith(b'%PDF-1.4') and pdf.rstrip().endswith(b'%%EOF'), 'Test attachment is not a PDF document')
    return pdf


def wait_for(driver, condition, timeout=TIMEOUT):
    return WebDriverWait(driver, timeout, poll_frequency=0.2).until(condition)


def find_text(driver, selector: str, text: str):
    return wait_for(driver, lambda d: next((element for element in d.find_elements(By.CSS_SELECTOR, selector)
                                            if text in element.text), False))


def register(driver, display_name: str, email: str, phone: str) -> dict:
    driver.get(BASE_URL)
    wait_for(driver, EC.element_to_be_clickable((By.XPATH, "//button[contains(.,'Start Secure Messaging')]"))).click()
    wait_for(driver, EC.presence_of_element_located((By.ID, 'displayName')))
    driver.find_element(By.ID, 'displayName').send_keys(display_name)
    driver.find_element(By.ID, 'phoneNumber').send_keys(phone)
    driver.find_element(By.ID, 'email').send_keys(email)
    driver.find_element(By.ID, 'password').send_keys(PASSWORD)
    wait_for(driver, EC.element_to_be_clickable((By.XPATH, "//button[contains(.,'Create Secure Account')]"))).click()
    wait_for(driver, EC.presence_of_element_located((By.CSS_SELECTOR, '.qx-shell')), timeout=180)
    wait_for(driver, EC.presence_of_element_located((By.CSS_SELECTOR, '.wa-sidebar')))
    user = driver.execute_script("return JSON.parse(sessionStorage.getItem('pqc_auth_user') || 'null')")
    check(driver.execute_script("return localStorage.getItem('pqc_auth_user')") is None,
          'Bearer session was persisted to localStorage instead of tab-scoped sessionStorage')
    check(bool(user and user.get('uid') and user.get('idToken') and user.get('deviceId')),
          'Registration did not persist a complete authenticated device session')
    return user


def unlock_vault(driver, password: str, *, test_wrong_password=False) -> float:
    started = time.perf_counter()
    field = wait_for(driver, EC.presence_of_element_located((By.ID, 'vault-password')))
    if test_wrong_password:
        field.send_keys('incorrect-vault-password')
        driver.find_element(By.XPATH, "//button[normalize-space()='Unlock and continue']").click()
        find_text(driver, '.qx-vault-error', 'incorrect')
        check(bool(driver.find_elements(By.ID, 'vault-password')),
              'An incorrect vault password unlocked the local identity')
        field = driver.find_element(By.ID, 'vault-password')
    field.send_keys(password)
    driver.find_element(By.XPATH, "//button[normalize-space()='Unlock and continue']").click()
    wait_for(driver, EC.presence_of_element_located((By.CSS_SELECTOR, '.qx-shell')), timeout=180)
    return (time.perf_counter() - started) * 1000


def assert_vault_encrypted_at_rest(driver) -> None:
    result = driver.execute_async_script('''
      const done = arguments[0];
      const open = indexedDB.open('quantx-crypto-v2', 1);
      open.onerror = () => done({error: String(open.error)});
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('secrets', 'readonly');
        const store = tx.objectStore('secrets');
        let keys, values;
        store.getAllKeys().onsuccess = event => { keys = event.target.result; };
        store.getAll().onsuccess = event => { values = event.target.result; };
        tx.oncomplete = () => done({rows: keys.map((key, i) => ({key, value: values[i]}))});
        tx.onerror = () => done({error: String(tx.error)});
      };
    ''')
    check(not result.get('error'), f'Could not inspect local encrypted storage: {result.get("error")}')
    # UUID is read separately to avoid treating a storage key as proof based on
    # an unrelated account record in the same browser database.
    uid = driver.execute_script("return JSON.parse(sessionStorage.getItem('pqc_auth_user')).uid")
    own_records = [row for row in result['rows'] if row['key'].startswith(f'identity:{uid}:')]
    check(bool(own_records), 'No identity record was found in the browser vault')
    check(all(row['value'].get('__quantxVaultRecord') == 1 for row in own_records),
          'Private identity bytes are not encrypted in IndexedDB')
    serialized = json.dumps(own_records)
    check('secretKey' not in serialized and 'secret_key' not in serialized,
          'A private key field was found in the persisted vault record')


def add_contact(driver, phone: str) -> None:
    wait_for(driver, EC.element_to_be_clickable((By.CSS_SELECTOR, 'button[title="Menu"]'))).click()
    wait_for(driver, EC.element_to_be_clickable((By.XPATH, "//button[contains(@class,'wa-menu-item') and normalize-space()='New chat']"))).click()
    wait_for(driver, EC.visibility_of_element_located((By.CSS_SELECTOR, 'input[placeholder="Phone number"]'))).send_keys(phone)
    driver.find_element(By.CSS_SELECTOR, '.wa-add-contact-btn').click()
    find_text(driver, '.wa-feedback', 'Secured link')
    driver.find_element(By.CSS_SELECTOR, '.wa-close-btn').click()
    wait_for(driver, EC.presence_of_element_located((By.CSS_SELECTOR, 'textarea[placeholder="Type a secure message…"]')))


def send_text(driver, message: str) -> None:
    composer = wait_for(driver, EC.presence_of_element_located((By.CSS_SELECTOR, 'textarea[placeholder="Type a secure message…"]')))
    # ChromeDriver's legacy send_keys path rejects non-BMP emoji. CDP inserts
    # into the focused real textarea and dispatches the normal browser input.
    composer.click()
    driver.execute_cdp_cmd('Input.insertText', {'text': message})
    composer.send_keys(Keys.ENTER)
    find_text(driver, '.qx-msg-text', message)


def network_payloads(driver, endpoint: str) -> list[dict]:
    payloads = []
    for entry in driver.get_log('performance'):
        try:
            event = json.loads(entry['message'])['message']
        except (KeyError, ValueError):
            continue
        if event.get('method') != 'Network.requestWillBeSent':
            continue
        request = event.get('params', {}).get('request', {})
        if request.get('url', '').endswith(endpoint) and request.get('postData'):
            try:
                payloads.append(json.loads(request['postData']))
            except ValueError:
                continue
    return payloads


def network_statuses(driver) -> list[dict]:
    statuses = []
    for entry in driver.get_log('performance'):
        try:
            event = json.loads(entry['message'])['message']
        except (KeyError, ValueError):
            continue
        params = event.get('params', {})
        if event.get('method') == 'Network.responseReceived':
            response = params.get('response', {})
            url = response.get('url', '')
            if '/api/media/' in url or '/api/chat/messages/send' in url:
                statuses.append({'path': url.split('?', 1)[0].split('/')[-1], 'status': response.get('status')})
    return statuses


def assert_no_external_plaintext(driver, sensitive_values: list[str]) -> None:
    for entry in driver.get_log('performance'):
        try:
            event = json.loads(entry['message'])['message']
        except (KeyError, ValueError):
            continue
        if event.get('method') != 'Network.requestWillBeSent':
            continue
        request = event.get('params', {}).get('request', {})
        url = request.get('url', '')
        if url.startswith(BASE_URL):
            continue
        post_data = request.get('postData', '')
        check(not post_data, 'Browser attempted an external POST while testing local encrypted messaging')
        check(not any(value and value in url for value in sensitive_values),
              'A message or test identity value appeared in an external request URL')
        check(not any(value and value in post_data for value in sensitive_values),
              'Plaintext appeared in an external request body')


def attachment_debug(driver) -> dict:
    return {
        'statusMessages': [e.text for e in driver.find_elements(By.CSS_SELECTOR, '.qx-status-toast') if e.text],
        'previewVisible': bool(driver.find_elements(By.CSS_SELECTOR, '.qx-media-preview-overlay')),
        'renderedMessages': [e.text[:160] for e in driver.find_elements(By.CSS_SELECTOR, '.qx-msg-row')[-4:]],
        'networkResponses': network_statuses(driver),
        'browserErrors': driver.execute_script('return window.__quantxTestErrors || []'),
    }


def browser_fetch(driver, url: str, token: str, *, method='GET', body=None) -> dict:
    return driver.execute_async_script('''
      const [url, token, method, body, done] = arguments;
      fetch(url, {method, headers: {Authorization: `Bearer ${token}`, ...(body ? {'Content-Type':'application/json'} : {})},
        ...(body ? {body: JSON.stringify(body)} : {})})
        .then(async response => done({status: response.status, text: await response.text()}))
        .catch(error => done({status: 0, text: String(error)}));
    ''', url, token, method, body)


def stored_envelope(thread_id: str, message_id: str) -> dict:
    with psycopg2.connect(DATABASE_URL) as connection, connection.cursor() as cursor:
        cursor.execute('SELECT body FROM messages WHERE thread_id=%s AND body->>\'message_id\'=%s',
                       (thread_id, message_id))
        row = cursor.fetchone()
    check(row is not None, 'Encrypted message envelope was not persisted')
    return row[0]


def chrome_options(profile: str):
    options = webdriver.ChromeOptions()
    options.binary_location = CHROMIUM
    options.add_argument('--headless=new')
    options.add_argument('--no-sandbox')
    options.add_argument('--disable-dev-shm-usage')
    options.add_argument('--disable-gpu')
    options.add_argument(f'--user-data-dir={profile}')
    options.set_capability('goog:loggingPrefs', {'performance': 'ALL', 'browser': 'SEVERE'})
    return options


def main() -> None:
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(f'{BASE_URL}/api/health/db', timeout=5) as health:
        check(health.status == 200, 'FastAPI health check did not confirm database connectivity')

    run_id = uuid4().hex[:10]
    phone_a = f'+923{str(uuid4().int % 1_000_000_000).zfill(9)}'
    phone_b = f'+923{str(uuid4().int % 1_000_000_000).zfill(9)}'
    user_a = {'name': 'Alice E2E', 'email': f'alice-{run_id}@example.invalid', 'phone': phone_a}
    user_b = {'name': 'Bob E2E', 'email': f'bob-{run_id}@example.invalid', 'phone': phone_b}
    drivers = []
    vault_unlock_samples_ms = []
    message_delivery_samples = []

    with tempfile.TemporaryDirectory(prefix='quantx-browser-a-') as profile_a, \
            tempfile.TemporaryDirectory(prefix='quantx-browser-b-') as profile_b:
        driver_a = webdriver.Chrome(service=Service(CHROMEDRIVER), options=chrome_options(profile_a))
        drivers.append(driver_a)
        driver_b = webdriver.Chrome(service=Service(CHROMEDRIVER), options=chrome_options(profile_b))
        drivers.append(driver_b)
        for driver in drivers:
            driver.set_window_size(1440, 920)
            driver.execute_cdp_cmd('Network.enable', {})
            driver.execute_script("window.__quantxTestErrors=[]; window.addEventListener('error',e=>window.__quantxTestErrors.push(String(e.message)))")

        account_a = register(driver_a, user_a['name'], user_a['email'], user_a['phone'])
        account_b = register(driver_b, user_b['name'], user_b['email'], user_b['phone'])
        check(account_a['uid'] != account_b['uid'], 'Isolated Chromium profiles did not create separate accounts')
        for driver, user in ((driver_a, account_a), (driver_b, account_b)):
            bundle = browser_fetch(driver, f"/api/keys/v2/bundle/{user['uid']}/pqc", user['idToken'])
            check(bundle['status'] == 200, 'A browser public identity bundle was not registered')

        add_contact(driver_a, user_b['phone'])
        add_contact(driver_b, user_a['phone'])

        unicode_message = f'Browser-to-browser hello {run_id} — Zażółć gęślą jaźń 🔐🌍'
        delivery_started = time.perf_counter()
        send_text(driver_a, unicode_message)
        find_text(driver_b, '.qx-msg-text', unicode_message)
        status_badge = wait_for(driver_a, EC.presence_of_element_located((By.CSS_SELECTOR, '.qx-chat-toolbar .qx-encryption-badge')))
        check('new messages are E2EE' in status_badge.text and 'Older messages may predate encryption' in status_badge.get_attribute('aria-label'),
              f'Direct-message status badge did not match the selected thread: {status_badge.text!r}')
        message_delivery_samples.append({'direction': 'a_to_b', 'payloadBytes': len(unicode_message.encode('utf-8')),
                                         'elapsedMs': (time.perf_counter() - delivery_started) * 1000})
        thread_id = '_'.join(sorted((account_a['uid'], account_b['uid'])))
        captured = network_payloads(driver_a, '/api/chat/messages/send')
        sent = next((item for item in captured if item.get('payload', {}).get('message_id')), None)
        check(sent is not None, 'No real versioned encrypted envelope was captured from Chromium')
        message_id = sent['payload']['message_id']
        envelope = stored_envelope(thread_id, message_id)
        serialized = json.dumps(envelope, ensure_ascii=False)
        check(unicode_message not in serialized, 'PostgreSQL stored the direct-message plaintext')
        check(bool(envelope.get('ciphertext_b64') and envelope.get('signature_b64')),
              'Persisted message is missing ciphertext or a signature')

        replay = browser_fetch(driver_a, '/api/chat/messages/send', account_a['idToken'], method='POST', body=sent)
        check(replay['status'] == 409, f'Duplicate message replay returned HTTP {replay["status"]}, expected 409')

        response_text = f'Encrypted response {run_id} — پاسخ سلام 👋'
        delivery_started = time.perf_counter()
        send_text(driver_b, response_text)
        find_text(driver_a, '.qx-msg-text', response_text)
        message_delivery_samples.append({'direction': 'b_to_a', 'payloadBytes': len(response_text.encode('utf-8')),
                                         'elapsedMs': (time.perf_counter() - delivery_started) * 1000})

        # Send an encrypted PDF through the actual composer and compare the
        # recipient's downloaded, locally decrypted blob to the original bytes.
        pdf_bytes = make_test_pdf()
        attachment_dir = tempfile.TemporaryDirectory(prefix='quantx-attachment-')
        attachment_path = str(Path(attachment_dir.name) / f'attachment-{run_id}.pdf')
        Path(attachment_path).write_bytes(pdf_bytes)
        try:
            file_input = driver_a.find_elements(By.CSS_SELECTOR, 'input[type="file"]')[0]
            driver_a.execute_script("arguments[0].removeAttribute('hidden'); arguments[0].style.display='block'", file_input)
            file_input.send_keys(attachment_path)
            wait_for(driver_a, EC.element_to_be_clickable((By.XPATH, "//button[normalize-space()='Send']"))).click()
            try:
                find_text(driver_a, '.qx-file-attach', f'attachment-{run_id}.pdf')
            except Exception as error:
                raise AssertionError(f'Attachment send failed in the sender browser: {attachment_debug(driver_a)}') from error
            attachment_link = wait_for(driver_b, lambda d: next((element for element in d.find_elements(By.CSS_SELECTOR, '.qx-file-attach')
                                                                  if f'attachment-{run_id}.pdf' in element.text), False), timeout=120)
            href = attachment_link.get_attribute('href')
            check(bool(href and href.startswith('blob:')), 'Recipient attachment did not resolve to a local decrypted blob')
            downloaded = driver_b.execute_async_script('''
              const [url, done] = arguments;
              fetch(url).then(r=>r.arrayBuffer()).then(b=>done(Array.from(new Uint8Array(b)))).catch(()=>done([]));
            ''', href)
            check(bytes(downloaded) == pdf_bytes, 'Recipient attachment bytes differ from the original file')
        finally:
            attachment_dir.cleanup()

        # Reload both independent browser profiles and decrypt the history again.
        driver_a.refresh()
        driver_b.refresh()
        wait_for(driver_a, EC.presence_of_element_located((By.ID, 'vault-password')))
        driver_a.save_screenshot(str(EVIDENCE_DIR / 'private-key-vault-locked.png'))
        vault_unlock_samples_ms.append(unlock_vault(driver_a, PASSWORD, test_wrong_password=True))
        vault_unlock_samples_ms.append(unlock_vault(driver_b, PASSWORD))
        assert_vault_encrypted_at_rest(driver_a)
        wait_for(driver_a, EC.element_to_be_clickable((By.XPATH, "//button[contains(@class,'wa-chat-item') and contains(.,'Bob E2E')]")), timeout=60).click()
        wait_for(driver_b, EC.element_to_be_clickable((By.XPATH, "//button[contains(@class,'wa-chat-item') and contains(.,'Alice E2E')]")), timeout=60).click()
        find_text(driver_a, '.qx-msg-text', unicode_message)
        find_text(driver_a, '.qx-msg-text', response_text)
        find_text(driver_b, '.qx-msg-text', unicode_message)
        find_text(driver_b, '.qx-msg-text', response_text)
        find_text(driver_b, '.qx-file-attach', f'attachment-{run_id}.pdf')

        # Explicit logout removes B's browser bearer session; login restores its
        # existing local cryptographic identity and sent-message history.
        driver_b.find_element(By.CSS_SELECTOR, 'button[title="Menu"]').click()
        wait_for(driver_b, EC.element_to_be_clickable((By.XPATH, "//button[contains(@class,'wa-menu-item') and normalize-space()='Sign Out']"))).click()
        wait_for(driver_b, EC.element_to_be_clickable((By.XPATH, "//button[normalize-space()='Sign In']"))).click()
        wait_for(driver_b, EC.visibility_of_element_located((By.ID, 'email')))
        check(driver_b.execute_script("return sessionStorage.getItem('pqc_auth_user')") is None,
              'Logout did not clear the browser bearer-token record')
        driver_b.find_element(By.ID, 'email').send_keys(user_b['email'])
        driver_b.find_element(By.ID, 'password').send_keys(PASSWORD)
        wait_for(driver_b, EC.element_to_be_clickable((By.CSS_SELECTOR, 'button.submit-btn'))).click()
        wait_for(driver_b, EC.presence_of_element_located((By.CSS_SELECTOR, '.qx-shell')), timeout=180)
        wait_for(driver_b, EC.element_to_be_clickable((By.XPATH, "//button[contains(@class,'wa-chat-item') and contains(.,'Alice E2E')]")), timeout=60).click()
        find_text(driver_b, '.qx-msg-text', unicode_message)

        driver_a.save_screenshot(str(EVIDENCE_DIR / 'two-user-browser-a.png'))
        driver_b.save_screenshot(str(EVIDENCE_DIR / 'two-user-browser-b.png'))

        with psycopg2.connect(DATABASE_URL) as connection, connection.cursor() as cursor:
            cursor.execute('SELECT body->>\'signature_b64\' FROM messages WHERE body->>\'message_id\'=%s', (message_id,))
            signature = bytearray(base64.b64decode(cursor.fetchone()[0]))
            signature[0] ^= 1
            mutated = base64.b64encode(signature).decode('ascii')
            cursor.execute('''UPDATE messages SET body=jsonb_set(body,'{signature_b64}',to_jsonb(%s::text),false)
                              WHERE body->>'message_id'=%s''', (mutated, message_id))
        driver_b.refresh()
        vault_unlock_samples_ms.append(unlock_vault(driver_b, PASSWORD))
        wait_for(driver_b, EC.element_to_be_clickable((By.XPATH, "//button[contains(@class,'wa-chat-item') and contains(.,'Alice E2E')]")), timeout=60).click()
        find_text(driver_b, '.qx-msg-text', 'Unable to verify or decrypt')

        errors = []
        for driver in drivers:
            errors.extend(driver.execute_script('return window.__quantxTestErrors || []'))
        check(not errors, 'Browser JavaScript errors occurred: ' + '; '.join(errors[:3]))

        assert_no_external_plaintext(drivers[0], [unicode_message, response_text, user_a['email'], user_b['email'], PASSWORD])
        assert_no_external_plaintext(drivers[1], [unicode_message, response_text, user_a['email'], user_b['email'], PASSWORD])

        driver_a.find_element(By.CSS_SELECTOR, '.wa-profile-btn').click()
        vault_controls = wait_for(driver_a, EC.presence_of_element_located((By.CSS_SELECTOR, '.qx-vault-controls')))
        driver_a.execute_script('arguments[0].scrollIntoView({block:"center"})', vault_controls)
        driver_a.save_screenshot(str(EVIDENCE_DIR / 'private-key-vault-settings.png'))

        def benchmark_stats(values):
            ordered = sorted(values)
            return {
                'sampleCount': len(ordered),
                'meanMs': sum(ordered) / len(ordered),
                'medianMs': ordered[len(ordered) // 2] if len(ordered) % 2 else (ordered[len(ordered) // 2 - 1] + ordered[len(ordered) // 2]) / 2,
                'p95Ms': ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)],
                'minMs': ordered[0],
                'maxMs': ordered[-1],
                'samplesMs': ordered,
            }

        benchmark_dir = BENCHMARK_DIR
        benchmark_dir.mkdir(parents=True, exist_ok=True)
        browser_benchmark = {
            'schemaVersion': 1,
            'environment': {
                'testDateUtc': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
                'os': platform_info.platform(),
                'python': platform_info.python_version(),
                'browser': driver_a.capabilities.get('browserName'),
                'browserVersion': driver_a.capabilities.get('browserVersion'),
                'userAgent': driver_a.execute_script('return navigator.userAgent'),
                'logicalCpuCount': driver_a.execute_script('return navigator.hardwareConcurrency'),
                'isolatedBrowserProfiles': 2,
            },
            'methodology': {
                'messageDelivery': 'Wall-clock duration from sender interaction through actual backend persistence and recipient browser poll, signature/context verification, decryption, and DOM rendering.',
                'vaultUnlock': 'Wall-clock duration from password submission to the real app shell appearing after vault unlock and identity restoration.',
                'limits': 'Two real browser-to-browser message deliveries and three vault unlocks from one local run. These are smoke measurements, not a stable device comparison.',
            },
            'messageDelivery': {
                'statistics': benchmark_stats([item['elapsedMs'] for item in message_delivery_samples]),
                'samples': message_delivery_samples,
            },
            'vaultUnlock': {
                'statistics': benchmark_stats(vault_unlock_samples_ms),
                'samplesMs': vault_unlock_samples_ms,
            },
        }
        (benchmark_dir / 'quantx-live-browser-benchmark.json').write_text(json.dumps(browser_benchmark, indent=2) + '\n')
        csv_buffer = io.StringIO()
        csv_writer = csv.writer(csv_buffer)
        csv_writer.writerow(['metric', 'sample_count', 'payload_bytes', 'elapsed_ms', 'direction'])
        for sample in message_delivery_samples:
            csv_writer.writerow(['message_delivery', len(message_delivery_samples), sample['payloadBytes'], f"{sample['elapsedMs']:.6f}", sample['direction']])
        for elapsed_ms in vault_unlock_samples_ms:
            csv_writer.writerow(['vault_unlock', len(vault_unlock_samples_ms), '', f'{elapsed_ms:.6f}', ''])
        (benchmark_dir / 'quantx-live-browser-benchmark.csv').write_text(csv_buffer.getvalue())

        for driver in reversed(drivers):
            driver.quit()

    print(json.dumps({
        'status': 'passed', 'workflow': 'two isolated system Chromium profiles',
        'accounts': 2, 'messages': 2, 'unicode': True, 'encryptedAttachmentBytes': len(pdf_bytes),
        'encryptedAtRest': True, 'replayRejected': True, 'reloadAndLoginHistory': True,
        'vaultLockedOnReload': True, 'wrongVaultPasswordRejected': True,
        'noExternalPlaintextRequests': True,
        'modifiedSignatureRejected': True,
        'screenshots': [str(EVIDENCE_DIR / 'two-user-browser-a.png'), str(EVIDENCE_DIR / 'two-user-browser-b.png')],
    }, indent=2))


if __name__ == '__main__':
    main()
