"""Exercise an actual demo upgrade using a generated learner and a disposable H2 file."""
import argparse
import contextlib
import hashlib
import json
import secrets
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

from smoke_runtime import API, Client
from verification_inputs import write_report
from verify_live_classroom import Session, local_port, stop

ROOT=Path(__file__).resolve().parents[1]

@contextlib.contextmanager
def instance(jar,folder,stage):
    port=local_port()
    url='http://127.0.0.1:'+str(port)
    with (folder/(stage+'.log')).open('wb') as log:
        process=subprocess.Popen(['java','-Xmx320m','-XX:ActiveProcessorCount=2','-jar',str(jar),
            '--server.address=127.0.0.1','--server.port='+str(port),'--spring.profiles.active=demo',
            '--spring.datasource.url=jdbc:h2:file:./classroom;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_ON_EXIT=FALSE;WRITE_DELAY=0;DEFAULT_NULL_ORDERING=HIGH',
            '--spring.datasource.username=sa','--spring.datasource.password=','--typeforge.compiler.enabled=false',
            '--typeforge.tutor.provider-url=','--typeforge.tutor.api-key=','--typeforge.tutor.model='],
            cwd=folder,stdout=log,stderr=log)
        try:
            client=Client(Session(),url,timeout=12)
            for _ in range(180):
                if process.poll() is not None:
                    raise RuntimeError(stage+' failed to open the disposable demo. Check '+str(log.name))
                try:
                    if client.request('GET',API+'/health')['status']=='UP':
                        break
                except (OSError,TimeoutError):
                    pass
                time.sleep(.5)
            else:
                raise RuntimeError('Demo failed to become ready')
            yield client
        finally:
            stop(process)


def check(old,new,folder,report):
    name='migration-'+uuid.uuid4().hex[:14]
    password=secrets.token_urlsafe(26)
    with instance(old,folder,'before') as client:
        user=client.register_and_login(name,password)
        def post(path,body):
            return client.request('POST',API+path,body,expected=(201,),key=uuid.uuid4().hex)
        release=client.request('GET',API+'/releases/active')['releaseId']
        topic=next(c for c in client.request('GET',API+'/concepts?releaseId='+release)['items'] if c['code']=='G12')
        room=post('/workspaces',{'releaseId':release,'title':'旧课件保留验证','guidanceMode':'ON_DEMAND'})['id']
        path='/workspaces/'+room+'/courseware/'+topic['id']
        brief={'interest':'音乐','requirements':'比较两个 PECS 方法签名。'}
        plan=post(path,{'approach':'AUTO','brief':brief})
        assert plan['brief']==brief and plan['revision']==1
        route=API+'/workspaces/'+room+'/learning-path'
        steps=client.request('GET',route)
        assert 'settings' not in steps
        keys=[c['conceptId'] for c in steps['steps']]
        assert len(keys) == len(set(keys)) == 16
        report['before']=dict(chapters=len(keys),revision=plan['revision'])
    with instance(new,folder,'after') as client:
        assert user['userId']==client.login(name,password)['userId']
        saved=client.request('GET',API+path+'?planId='+plan['id'])
        assert saved==plan
        active=client.request('GET',route)
        assert active['releaseId']==release
        assert sorted(keys)==sorted(s['conceptId'] for s in active['steps'])
        assert active['settings']==dict(revision=0,mode='GUIDED',targetIds=[],bookmark=None)
        mark=dict(conceptId=topic['id'],scene='practice',exerciseId=next(s['exerciseId'] for s in active['steps'] if s['conceptId']==topic['id']))
        assert mark['exerciseId'] is not None
        selection=dict(mode='DIAGNOSE',targetIds=[topic['id']],revision=0,bookmark=mark)
        assert client.request('PUT',route,selection)==dict(selection,revision=1)
        report['after']=dict(originalAccount=True,sameEdition=True,samePlan=True,routeRevision=1)
    with instance(new,folder,'restart') as client:
        assert user['userId']==client.login(name,password)['userId']
        assert client.request('GET',route)['settings']==dict(selection,revision=1)
        assert client.request('GET',API+path)==plan
        report['restart']=dict(originalPlan=True,exactBookmark=True)


def main():
    if not __debug__:
        raise RuntimeError("Run with assertions enabled")
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument('--before',required=True,type=Path)
    args.add_argument('--after',required=True,type=Path)
    inputs=args.parse_args()
    old=inputs.before.resolve(strict=True)
    new=inputs.after.resolve(strict=True)
    (ROOT/'.work').mkdir(exist_ok=True)
    folder=Path(tempfile.mkdtemp(prefix='upgrade-',dir=ROOT/'.work'))
    report={'result':'FAIL','beforeSHA256':hashlib.sha256(old.read_bytes()).hexdigest(),
        'afterSHA256':hashlib.sha256(new.read_bytes()).hexdigest()}
    try:
        check(old,new,folder,report)
        report['result']='PASS'
    finally:
        write_report(ROOT/'.work/demo-upgrade.json',report)
        print(json.dumps(report,indent=2))

if __name__=='__main__':
    main()
