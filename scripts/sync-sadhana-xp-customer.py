# Applies only this prepared, disabled integration to the adjacent customer checkout.
from pathlib import Path
import hashlib
root=Path(__file__).resolve().parent.parent
customer=(root/'../../sanatana').resolve()
assert customer.name=='sanatana' and (customer/'server.ts').is_file()
files=list((root/'server/sadhanaXp').glob('*.ts'))+[root/'src/services/authoritativeXpClient.ts']
for source in files:
 target=customer/source.relative_to(root)
 if target.exists() and target.read_bytes()!=source.read_bytes():
  raise RuntimeError('Refusing to overwrite independently changed integration: '+str(target))
server=customer/'server.ts'
s=server.read_text(encoding='utf-8')
imp="import { createSadhanaXpRouter } from './server/sadhanaXp/router';"
mount="  app.use('/api/sadhana-xp', createSadhanaXpRouter());"
if imp not in s: s=imp+'\n'+s
if mount not in s:
 assert "  app.use('/api/chant', createChantRouter());" in s
 s=s.replace("  app.use('/api/chant', createChantRouter());",mount+"\n  app.use('/api/chant', createChantRouter());")
for source in files:
 target=customer/source.relative_to(root);target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(source.read_bytes())
server.write_text(s,encoding='utf-8',newline='\n')
print('Installed disabled XP router and shared client; existing routes preserved.')

extras={'integration/customer-sadhana-xp.netlify.template':'netlify/functions/sadhana-xp.ts','integration/customer-sadhana-xp.test.template':'tests/sadhanaXpEndpoint.test.ts'}
for source,dest in extras.items():
 target=customer/dest
 if target.exists() and target.read_bytes()!=(root/source).read_bytes():raise RuntimeError('Refusing to overwrite independently changed '+dest)
 target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((root/source).read_bytes())
netlify=customer/'netlify.toml';config=netlify.read_text(encoding='utf-8')
if 'from = "/api/sadhana-xp/*"' not in config:
 block='[[redirects]]\n  from = "/api/sadhana-xp/*"\n  to = "/.netlify/functions/sadhana-xp/:splat"\n  status = 200\n  force = true\n\n'
 assert '[[redirects]]' in config
 config=config.replace('[[redirects]]',block+'[[redirects]]',1)
 netlify.write_text(config,encoding='utf-8',newline='\n')
print('Prepared disabled Netlify handler and redirect, preserving existing routes.')
