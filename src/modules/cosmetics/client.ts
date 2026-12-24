"use client";
export async function rewardRequest(url: string, body?: unknown) {
    const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await r.json();
    if (!r.ok)
        throw new Error(data.error === 'appearance_changed' || data.error === 'frame_changed' || data.error === 'definition_changed' ? 'Запись изменилась. Обновите список.' : data.error === 'invalid_image' ? 'Нужен PNG/WebP 64–2048 px, до 5 МиБ. Рамка должна быть квадратной и иметь прозрачность.' : data.error === 'explicitly_revoked' ? 'Эта выдача отозвана. Обратитесь к администратору.' : 'Не удалось выполнить операцию: ' + (data.error ?? r.status));
    return data;
}
export async function uploadImage(file: File, kind: 'FRAME' | 'ACHIEVEMENT') {
    const r = await fetch('/api/admin/cosmetics/media?kind=' + kind, { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
    const data = await r.json();
    if (!r.ok)
        throw new Error('Изображение отклонено: ' + data.error);
    return data as {
        id: string;
        url: string;
    };
}
