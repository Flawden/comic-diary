import { AppearanceError } from '@/modules/appearance/policy';
export function positiveId(value: unknown): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
        throw new AppearanceError(400, 'invalid_id');
    return value;
}
export function text(value: unknown, max: number, required = false): string {
    if (typeof value !== 'string' || /[\x00-\x1f]/.test(value) || Array.from(value.trim()).length > max || (required && !value.trim()))
        throw new AppearanceError(400, 'invalid_text');
    return value.trim();
}
export const MEDIA_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function uuid(value: unknown): string {
    if (typeof value !== 'string' || !MEDIA_ID.test(value))
        throw new AppearanceError(400, 'invalid_request_id');
    return value;
}
export function frameUrl(media: string | null, legacy: string | null): string | null {
    return media && MEDIA_ID.test(media) ? '/media/rewards/' + media + '.webp' : legacy === 'beta_dragon_2026' ? '/avatar-frames/beta-dragon-2026.webp' : null;
}
export type Frame = {
    id: number;
    title: string;
    description: string;
    state: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
    public_enabled: boolean;
    revision: number;
    image_url: string | null;
    media_id: string | null;
    legacy_key: string | null;
    owners: number;
    owned: boolean;
    selected: boolean;
    received_at: string | null;
    rewards: {
        id: number;
        title: string;
    }[];
};
export const sourceLabels: Record<string, string> = { MANUAL: 'Персональная выдача', PUBLIC: 'Общедоступная выдача', ACHIEVEMENT: 'Достижение', LEGACY: 'Бета-тестирование' };
export const eventLabels: Record<string, string> = { CREATED: 'Создана', UPDATED: 'Изменена', PUBLISHED: 'Опубликована', ARCHIVED: 'Архивирована', PUBLIC_STARTED: 'Общедоступная выдача включена', PUBLIC_STOPPED: 'Общедоступная выдача остановлена', GRANTED: 'Выдан источник', REVOKED: 'Источник отозван', RESTORED: 'Источник восстановлен', SELECTED: 'Рамка установлена', REMOVED: 'Рамка снята' };
