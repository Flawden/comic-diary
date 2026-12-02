CREATE TABLE teahouse_notes (
 id serial PRIMARY KEY,
 placement varchar(16) NOT NULL CHECK (placement IN ('CATALOG','ADMIN')),
 title varchar(120) NOT NULL CHECK (length(trim(title)) > 0),
 body varchar(1000) NOT NULL CHECK (length(trim(body)) > 0),
 enabled boolean NOT NULL DEFAULT true,
 sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 9999),
 start_minute integer,
 end_minute integer,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 CHECK ((start_minute IS NULL AND end_minute IS NULL) OR
   (start_minute IS NOT NULL AND end_minute IS NOT NULL AND
    start_minute BETWEEN 0 AND 1439 AND end_minute BETWEEN 0 AND 1439 AND start_minute <> end_minute))
);
--> statement-breakpoint
CREATE TABLE teahouse_note_events (
 id serial PRIMARY KEY,
 note_id integer NOT NULL,
 actor_user_id integer REFERENCES users(id) ON DELETE SET NULL,
 action varchar(16) NOT NULL CHECK (action IN ('CREATED','UPDATED','DELETED')),
 revision integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO teahouse_notes(placement,title,body,sort_order) VALUES
 ('CATALOG','Не спешите выбирать','Иногда нужная история находит читателя раньше, чем он успевает её поискать.',0),
 ('CATALOG','У каждой истории свой ритм','Одни ждут тихого вечера, другие — чашки горячего чая и нескольких свободных минут.',1),
 ('CATALOG','Полка всегда немного волшебна','За знакомой обложкой может оказаться целый мир, о котором вы ещё не знали.',2),
 ('CATALOG','Читайте в своём темпе','Здесь не нужно никуда торопиться. Достаточно перевернуть первую страницу.',3),
 ('CATALOG','Оставьте место чуду','Порой самая интересная история начинается с простого: «А что это?»',4),
 ('CATALOG','Пусть вечер будет добрым','Мы сохраним место на полке для истории, которая подойдёт именно этому вечеру.',5),
 ('ADMIN','Перед публикацией','Проверь обложку, порядок глав и статус произведения. Всё готово? Тогда читатели смогут продолжить свою историю.',0);
