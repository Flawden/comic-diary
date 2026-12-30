const id='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
export function qaRoot(value) {
 if(typeof value!=='string'||!new RegExp('^\\.qa/holiday/(?:fullapp|image-'+id+')$').test(value))throw Error('DISPOSABLE_HOLIDAY_ROOT_REQUIRED');
 return value;
}
export function qaContainer(value) {
 if(typeof value!=='string'||!new RegExp('^dracoteka-holiday-(?:qa|image-'+id+')$').test(value))throw Error('DISPOSABLE_HOLIDAY_CONTAINER_REQUIRED');
 return value;
}
export function qaImage(value) {
 if(typeof value!=='string'||!/^(?:ghcr\.io\/flawden\/comic-diary@)?sha256:[a-f0-9]{64}$/.test(value))throw Error('IMMUTABLE_HOLIDAY_IMAGE_REQUIRED');
 return value;
}

export function requireCatalogue(status, finalUrl, origin, titles) {
 if(!['http://127.0.0.1:3198','http://127.0.0.1:3199'].includes(origin)||status!==200||finalUrl!==origin+'/'||
   !Array.isArray(titles)||titles.length!==2||!titles.includes('Зимняя тестовая история')||!titles.includes('История без обложки')){
  throw Error('REAL_SYNTHETIC_CATALOGUE_REQUIRED');
 }
}

export function qaControllerUser(uid, gid) {
 if(uid===undefined&&gid===undefined)return '0:0'; // Docker Desktop's non-POSIX host mapping.
 if(!Number.isInteger(uid)||!Number.isInteger(gid)||uid<0||gid<0||uid>2147483647||gid>2147483647)throw Error('HOST_FIXTURE_OWNER_REQUIRED');
 return `${uid}:${gid}`;
}
