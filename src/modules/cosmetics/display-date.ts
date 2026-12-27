// Reward timestamps are stored as instants. Keep their SSR and initial client
// representation identical, including dates close to midnight in other zones.
const date = new Intl.DateTimeFormat('ru-RU', {timeZone:'UTC'});
const dateTime = new Intl.DateTimeFormat('ru-RU', {
    timeZone:'UTC', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
});

export function rewardDate(value: string) {
    return date.format(new Date(value));
}

export function rewardDateTime(value: string) {
    return dateTime.format(new Date(value)) + ' UTC';
}
