"use client";
import {RewardRequestError, uploadErrorMessage} from './upload-errors';
export async function rewardRequest(url: string, body?: unknown) {
    try {
    const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await r.json();
    if (!r.ok)
        throw new RewardRequestError(data.error ?? 'request_failed', r.status, data.error === 'appearance_changed' || data.error === 'frame_changed' || data.error === 'definition_changed' ? 'Запись изменилась. Обновите список.' : data.error === 'invalid_image' ? uploadErrorMessage(data.error, data.reason) : data.error === 'explicitly_revoked' ? 'Эта выдача отозвана. Обратитесь к администратору.' : 'Не удалось выполнить операцию. Обновите страницу и попробуйте ещё раз.', data.reason);
    return data;
    } catch (e) {
        if (e instanceof RewardRequestError) throw e;
        throw new RewardRequestError('request_unavailable', 0, 'Не удалось выполнить операцию. Проверьте соединение и попробуйте ещё раз.');
    }
}
export async function uploadImage(file: File, kind: 'FRAME' | 'ACHIEVEMENT') {
    try {
    const r = await fetch('/api/admin/cosmetics/media?kind=' + kind, { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
    const data = await r.json().catch(() => ({}));
    if (!r.ok)
        throw new RewardRequestError(data.error ?? 'upload_unavailable', r.status, uploadErrorMessage(data.error, data.reason, kind), data.reason);
    return data as {
        id: string;
        url: string;
    };
    } catch (e) {
        if (e instanceof RewardRequestError) throw e;
        throw new RewardRequestError('upload_unavailable', 0, uploadErrorMessage('upload_unavailable'));
    }
}
