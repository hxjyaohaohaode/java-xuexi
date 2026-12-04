"""Maintain the reviewed OpenMAIC experience additions in the public contract."""
from pathlib import Path
import copy
import json

root=Path(__file__).resolve().parents[1]
path=root/'contracts/openapi.json'
spec=json.loads(path.read_text(encoding='utf-8'))
schemas=spec['components']['schemas']
schemas['PersonalCoursewareInput']['properties']['brief']['description']='Private revocable lesson brief. With snapshotId, creates a new immutable context preserving the selected source revisions; the original snapshot is not changed. Two empty strings withdraw the concept brief.'
ref=lambda name:{'$ref':'#/components/schemas/'+name}
text=lambda limit:{'type':'string','maxLength':limit}
uuid={'type':'string','format':'uuid'}
def obj(properties, required=None):
    return {'type':'object','additionalProperties':False,'properties':properties,'required':list(properties) if required is None else required}
schemas['CoursewareArrangementInput']=obj({'planId':uuid,'expectedRevision':{'type':'integer','minimum':1},'sceneKeys':{'type':'array','items':{'type':'string','minLength':1,'maxLength':160},'minItems':1,'maxItems':128,'uniqueItems':True}})
schemas['PrivateMaterial']=obj({'id':uuid,'assetId':uuid,'artifactId':uuid,'title':text(160),'filename':text(128),'mimeType':text(128),'byteSize':{'type':'integer','minimum':1,'maximum':1048576},'folder':text(60),'revision':{'type':'integer','minimum':1},'excerpt':text(512),'createdAt':{'type':'string','format':'date-time'},'downloadPath':text(256),'parser':text(64),'parserNote':text(512)})
schemas['MaterialPage']=obj({'items':{'type':'array','items':ref('PrivateMaterial'),'maxItems':100},'nextCursor':{'type':['string','null'],'format':'uuid'},'folders':{'type':'array','items':text(60),'maxItems':100}})
schemas['MaterialFolderInput']=obj({'name':{'type':'string','minLength':1,'maxLength':60}})
schemas['MaterialMoveInput']=obj({'folder':text(60),'expectedRevision':{'type':'integer','minimum':1}})
schemas['MaterialUploadInput']=obj({'file':{'type':'string','format':'binary'},'folder':text(60)},['file'])
base=spec['paths']['/workspaces/{id}/courseware/{conceptId}']['post']
csrf=copy.deepcopy(next(p for p in base['parameters'] if p['name']=='X-CSRF-TOKEN'))
idem=copy.deepcopy(next(p for p in base['parameters'] if p['name']=='Idempotency-Key'))
errors={k:copy.deepcopy(v) for k,v in base['responses'].items() if k!='201'}
def operation(identity, summary, tag, path_names, output, method='post', input_name=None, idempotent=False, multipart=False):
    parameters=[{'name':name,'in':'path','required':True,'schema':uuid} for name in path_names]
    if method!='get':parameters.append(csrf)
    if idempotent:parameters.append(idem)
    code='201' if method=='post' else '200'
    result={'operationId':identity,'summary':summary,'description':summary,'tags':[tag],'x-status':'implemented','parameters':parameters,'responses':{code:{'description':'实际持久化结果','content':{'application/json':{'schema':ref(output)}}},**errors}}
    if input_name:result['requestBody']={'required':True,'content':{'multipart/form-data' if multipart else 'application/json':{'schema':ref(input_name)}}}
    return result
spec['paths']['/workspaces/{id}/courseware/{conceptId}/arrange']={'post':operation('arrangePersonalCourseware','版本化调整本人的课堂活动顺序与删减','M06',['id','conceptId'],'PersonalCoursewarePlan',input_name='CoursewareArrangementInput',idempotent=True)}
tag=spec['paths']['/workspaces/{id}/assets']['post']['tags'][0]
listing=operation('listPrivateMaterials','分页读取本人的文档资料与文件夹',tag,['id'],'MaterialPage',method='get')
listing['parameters'] += [{'name':'cursor','in':'query','schema':uuid},{'name':'limit','in':'query','schema':{'type':'integer','minimum':1,'maximum':100,'default':100}}]
listing['parameters'] += [{'name':'q','in':'query','schema':text(120)},{'name':'folder','in':'query','schema':text(60)}]
upload=operation('uploadPrivateMaterial','原文件和提取正文原子保存为带来源的私人文档',tag,['id'],'PrivateMaterial',input_name='MaterialUploadInput',idempotent=True,multipart=True)
upload['responses']['413']=copy.deepcopy(errors['400'])
spec['paths']['/workspaces/{id}/materials']={'get':listing,'post':upload}
spec['paths']['/workspaces/{id}/material-folders']={'post':operation('createMaterialFolder','创建本空间资料文件夹',tag,['id'],'MaterialFolderInput',input_name='MaterialFolderInput',idempotent=True)}
spec['paths']['/materials/{id}']={'patch':operation('movePrivateMaterial','按预期版本移动本人资料到文件夹',tag,['id'],'PrivateMaterial',method='patch',input_name='MaterialMoveInput')}
path.write_text(json.dumps(spec,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
