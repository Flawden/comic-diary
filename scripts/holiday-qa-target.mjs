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
