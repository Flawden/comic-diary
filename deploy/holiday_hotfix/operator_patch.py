"""Pure reviewed patch construction. No filesystem, Docker, SSH or live execution."""
import ast
import copy
import re


ID=re.compile(r'sha256:[a-f0-9]{64}')
REF=re.compile(r'ghcr\.io/flawden/comic-diary@sha256:[a-f0-9]{64}')


def require(condition):
    if not condition:raise ValueError('EXACT_REVIEWED_OPERATOR_STATE_REQUIRED')


def compose_candidate(current, old_ref, new_ref, enabled, revision=None):
    require(type(enabled) is bool and isinstance(old_ref,str) and (ID.fullmatch(old_ref) or REF.fullmatch(old_ref)) and isinstance(new_ref,str) and REF.fullmatch(new_ref))
    require(isinstance(current,dict))
    services=current.get('services')
    require(isinstance(services,dict) and set(services)=={'db','app','proxy'})
    app=current['services']['app'];require(isinstance(app,dict) and app.get('image')==old_ref)
    env=app.get('environment');require(isinstance(env,dict))
    reader=env.get('READER_MVP_ENABLED')
    require(reader is False or type(reader) is str and reader=='false')
    candidate=copy.deepcopy(current)
    candidate['services']['app']['image']=new_ref
    for key in ['HOLIDAY_SNOW_ENABLED','HOLIDAY_GARLAND_ENABLED']:
        candidate['services']['app']['environment'][key]='true' if enabled else 'false'
    if revision is not None:
        require(isinstance(revision,str) and re.fullmatch(r'[a-f0-9]{40}',revision))
        candidate['services']['app']['environment']['COMIC_DIARY_BUILD_SHA']=revision
    return candidate

def pin_candidate(source, old_id, new_id):
    require(isinstance(source,str) and isinstance(old_id,str) and isinstance(new_id,str) and ID.fullmatch(old_id) and ID.fullmatch(new_id))
    tree=ast.parse(source)
    assignments=[node for node in tree.body if isinstance(node,ast.Assign) and len(node.targets)==1 and isinstance(node.targets[0],ast.Name) and node.targets[0].id=='APP']
    require(len(assignments)==1)
    value=assignments[0].value
    if isinstance(value,ast.Dict):
        selected=[v for k,v in zip(value.keys,value.values) if isinstance(k,ast.Constant) and k.value=='production']
        require(len(selected)==1);value=selected[0]
    require(isinstance(value,ast.Constant) and value.value==old_id and value.lineno==value.end_lineno)
    lines=source.splitlines(keepends=True);line=lines[value.lineno-1]
    encoded=line.encode('utf-8');start=value.col_offset;end=value.end_col_offset
    lines[value.lineno-1]=(encoded[:start]+repr(new_id).encode()+encoded[end:]).decode('utf-8')
    result=''.join(lines)
    value.value=new_id
    require(ast.dump(tree,include_attributes=False)==ast.dump(ast.parse(result),include_attributes=False))
    return result

def authority_candidate(record, old_id, new_id, machine_id):
    require(isinstance(record,dict) and isinstance(old_id,str) and ID.fullmatch(old_id)
            and isinstance(new_id,str) and ID.fullmatch(new_id) and isinstance(machine_id,str)
            and re.fullmatch(r'[a-f0-9]{32}',machine_id))
    require(record.get('approved') is True and record.get('kind')=='production'
            and record.get('project')=='dracoteka-production' and record.get('hostMachineId')==machine_id
            and record.get('image')==old_id)
    candidate=copy.deepcopy(record);candidate['image']=new_id
    return candidate
