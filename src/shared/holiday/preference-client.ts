"use client";
import {useSyncExternalStore} from 'react';
import {createPreferenceStore} from './preferences';
const event='holiday-settings-preference';
export const holidayStore=createPreferenceStore(()=>localStorage,()=>window.dispatchEvent(new Event(event)));
function subscribe(notify:()=>void){window.addEventListener('storage',notify);window.addEventListener(event,notify);return()=>{window.removeEventListener('storage',notify);window.removeEventListener(event,notify);};}
export const useHolidayPreferences=()=>useSyncExternalStore(subscribe,holidayStore.snapshot,holidayStore.serverSnapshot);
