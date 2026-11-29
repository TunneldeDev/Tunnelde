import pathlib, subprocess, tempfile, shutil, os, secrets, shlex, base64

# Owned temporary Keychain only. Never inspect the login Keychain or app credentials.
root=pathlib.Path(tempfile.mkdtemp(prefix='tunnelde-signing-qa-'))
password=secrets.token_urlsafe(24)
keychain=root/'qa.keychain-db'
def run(*args,check=True,env=None):
    p=subprocess.run(args,capture_output=True,text=True,timeout=30,env=env)
    if check and p.returncode:
        raise RuntimeError(str(args[:2])+': '+p.stderr)
    return p
signing_script=str(pathlib.Path(__file__).resolve().parents[1]/'publishing'/'macos-signing.mjs')
signing_env=None
signing_directory=None
original_keychains=shlex.split(run('/usr/bin/security','list-keychains','-d','user').stdout)
try:
    (root/'openssl.cnf').write_text('''[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=Tunnelde Isolated Signing QA
[ext]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=critical,codeSigning
''')
    run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',str(root/'key.pem'),'-out',str(root/'cert.pem'),'-days','1','-config',str(root/'openssl.cnf'))
    run('openssl','pkcs12','-export',*(['-legacy'] if '-legacy' in run('openssl','pkcs12','-help',check=False).stderr else []),'-inkey',str(root/'key.pem'),'-in',str(root/'cert.pem'),'-out',str(root/'cert.p12'),'-passout','pass:'+password)
    run('/usr/bin/security','create-keychain','-p',password,str(keychain))
    run('/usr/bin/security','unlock-keychain','-p',password,str(keychain))
    identity=run('openssl','x509','-in',str(root/'cert.pem'),'-noout','-fingerprint','-sha1').stdout.strip().split('=')[1].replace(':','')
    signing_env={**os.environ,
      'APPLE_CERTIFICATE':base64.b64encode((root/'cert.p12').read_bytes()).decode(),
      'APPLE_CERTIFICATE_PASSWORD':password,
      'APPLE_SIGNING_IDENTITY':'Tunnelde Isolated Signing QA',
      'MACOS_SIGNING_CERTIFICATE_SHA1':identity,
      'RUNNER_TEMP':str(root),'GITHUB_ENV':str(root/'actions.env')}
    run('node',signing_script,'import',env=signing_env)
    signing_directory=(root/'actions.env').read_text().strip().split('=',1)[1]
    signing_keychain=pathlib.Path(signing_directory)/'release.keychain-db'
    source=root/'reader.c'
    source.write_text('''#include <Security/Security.h>
#include <stdio.h>
#include <string.h>
int main(int argc,char **argv) {
 SecKeychainRef kc=NULL; OSStatus s=SecKeychainOpen(argv[1],&kc);
 SecKeychainSetUserInteractionAllowed(false);
 if(s) return 1;
 const char *service="tunnelde-isolated-signing-qa", *account="owned-fixture";
 if(!strcmp(argv[2],"save")) s=SecKeychainAddGenericPassword(kc,strlen(service),service,strlen(account),account,7,"fixture",NULL);
 else { UInt32 n=0; void *p=NULL; s=SecKeychainFindGenericPassword(kc,strlen(service),service,strlen(account),account,&n,&p,NULL); if(!s) SecKeychainItemFreeContent(NULL,p); }
 printf("status=%d\\n",(int)s); CFRelease(kc); return s?2:0;
}
''')
    exe=root/'reader'
    run('clang',str(source),'-framework','Security','-framework','CoreFoundation','-o',str(exe))
    run('/usr/bin/codesign','--force','--sign',identity,'--keychain',str(signing_keychain),'--identifier','com.tunnelde.signing-qa',str(exe))
    run('/usr/bin/codesign','--verify','--strict',str(exe))
    requirement1=run('/usr/bin/codesign','-d','-r-',str(exe)).stderr
    first=run(str(exe),str(keychain),'save',check=False)
    assert first.returncode == 0, first.stdout
    source.write_text(source.read_text()+'\nconst char *different_build="version-two";\n')
    run('clang',str(source),'-framework','Security','-framework','CoreFoundation','-o',str(exe))
    run('/usr/bin/codesign','--force','--sign',identity,'--keychain',str(signing_keychain),'--identifier','com.tunnelde.signing-qa',str(exe))
    requirement2=run('/usr/bin/codesign','-d','-r-',str(exe)).stderr
    second=run(str(exe),str(keychain),'read',check=False)
    assert second.returncode == 0, second.stdout
    assert requirement1 == requirement2
    assert 'cdhash' not in requirement2
    requirement='=identifier \"com.tunnelde.signing-qa\" and anchor = H\"'+identity+'\"'
    run('/usr/bin/codesign','--verify','--strict','--test-requirement',requirement,str(exe))
    run('/usr/bin/codesign','--force','--sign','-','--identifier','com.tunnelde.signing-qa',str(exe))
    third=run(str(exe),str(keychain),'read',check=False)
    assert third.returncode != 0, 'Ad-hoc executable must not inherit the signed app credential'
    assert run('/usr/bin/codesign','--verify','--strict','--test-requirement',requirement,str(exe),check=False).returncode != 0
    print('Persistent signer retained Keychain access across rebuilt executables; ad-hoc replacement denied.')
finally:
    if signing_directory:
        run('node',signing_script,'cleanup',env={**signing_env,'TUNNELDE_MACOS_SIGNING_DIR':signing_directory})
        assert not pathlib.Path(signing_directory).exists()
    run('/usr/bin/security','list-keychains','-d','user','-s',*original_keychains,check=False)
    run('/usr/bin/security','delete-keychain',str(keychain),check=False)
    shutil.rmtree(root)
