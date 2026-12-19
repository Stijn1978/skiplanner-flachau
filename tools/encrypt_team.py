"""Versleutelt de ledenlijst (namen, telefoon, bloedgroep) + groepsfoto naar app/data/team.enc.

De bron staat in private/ en gaat NOOIT naar GitHub. In de repo staat alleen het versleutelde bestand;
de app ontsleutelt het met het groepswachtwoord (AES-GCM, sleutel via PBKDF2-SHA256).

  python3 tools/encrypt_team.py            # wachtwoord uit private/PASSWORD.txt (wordt aangemaakt als het ontbreekt)
"""
import base64, json, os, secrets
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / 'private'
ITER = 600_000
WORDS = ('berg gondel piste schans lawine sneeuw poeder hut gluhwein jager kabel stoeltje sleep ijs ster zon wolk mist '
         'gems arend marmot spar rots kam top dal beek brug skistok helm bril want sjaal muts bier schnaps strudel kaas '
         'speck knodel zwart rood blauw vlag ankerlift ratrak skileraar sprong bocht carve wedel ski board fondue '
         'dennen vos haas uil raaf ijspegel kristal vonk lantaarn oven pan soep worst taart koffie thee rum').split()

def password():
    f = PRIV / 'PASSWORD.txt'
    if not f.exists():
        pw = '-'.join(secrets.choice(WORDS) for _ in range(4)) + '-' + str(secrets.randbelow(90) + 10)
        f.write_text(pw + '\n')
    return f.read_text().strip()

def main():
    data = json.loads((PRIV / 'members.json').read_text())
    photo = PRIV / 'groep.webp'
    if photo.exists():
        data['photo'] = 'data:image/webp;base64,' + base64.b64encode(photo.read_bytes()).decode()
    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITER).derive(password().encode())
    ct = AESGCM(key).encrypt(iv, json.dumps(data, ensure_ascii=False).encode(), None)
    b = lambda x: base64.b64encode(x).decode()
    out = ROOT / 'app/data/team.enc'
    out.write_text(json.dumps({'v': 1, 'iter': ITER, 'salt': b(salt), 'iv': b(iv), 'ct': b(ct)}))
    print(out, out.stat().st_size, 'bytes,', len(data['members']), 'leden')

if __name__ == '__main__':
    main()
