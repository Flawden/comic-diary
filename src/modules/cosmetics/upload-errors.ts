const reasons: Record<string, string> = {
    empty_file: 'Выбран пустой файл. Выберите другое изображение.',
    file_size: 'Файл слишком большой. Максимальный размер — 5 МиБ.',
    unsupported_format: 'Поддерживаются только изображения PNG и WebP.',
    mime_mismatch: 'Содержимое файла не соответствует его формату. Экспортируйте изображение заново в PNG или WebP.',
    animated_image: 'Анимация не поддерживается. Выберите неподвижное изображение PNG или WebP.',
    dimensions: 'Размер изображения должен быть от 64 до 2048 пикселей по каждой стороне.',
    not_square: 'Изображение должно быть квадратным: ширина и высота должны совпадать.',
    no_transparency: 'У рамки должен быть прозрачный фон. Удалите непрозрачный фон и сохраните файл в PNG или WebP.',
    fully_transparent: 'Изображение полностью прозрачное. В рамке должны быть видимые элементы.',
    normalized_size: 'После обработки изображение слишком большое. Уменьшите его размер или сложность.',
    unreadable_image: 'Не удалось прочитать изображение. Проверьте файл или экспортируйте его заново в PNG или WebP.',
};
export function uploadErrorMessage(code: string, reason?: string, kind: 'FRAME' | 'ACHIEVEMENT' = 'FRAME') {
    if (reason && Object.hasOwn(reasons, reason)) return reasons[reason];
    if (code === 'body_too_large' || code === 'image_too_large') return reasons.file_size;
    if (code === 'unauthorized') return 'Сессия истекла. Войдите в аккаунт и повторите загрузку.';
    if (code === 'forbidden' || code === 'forbidden_origin') return 'Нет доступа к загрузке. Обновите страницу или обратитесь к администратору.';
    if (code === 'rate_limited') return 'Слишком много попыток загрузки. Подождите и попробуйте ещё раз.';
    if (code === 'invalid_image') return kind === 'FRAME'
        ? 'Выберите квадратное изображение PNG или WebP с прозрачным фоном.'
        : 'Выберите неподвижное изображение PNG или WebP размером от 64 до 2048 пикселей.';
    return 'Не удалось загрузить изображение. Проверьте соединение и попробуйте ещё раз.';
}
export class RewardRequestError extends Error {
    constructor(readonly code: string, readonly status: number, message: string, readonly reason?: string) {
        super(message);
        this.name = 'RewardRequestError';
    }
}
