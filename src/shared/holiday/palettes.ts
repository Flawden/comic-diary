/** Owner-supplied palette names, colours and order, preserved verbatim. */
export const holidayPalettes = [
  {
    "id": "classic",
    "name": "Уютное Рождество",
    "colors": [
      "#ffdf9d",
      "#e98672",
      "#90dcad",
      "#ffd28a",
      "#a4c7ef",
      "#ffe5b0"
    ]
  },
  {
    "id": "traditional",
    "name": "Классический Новый год",
    "colors": [
      "#f4544d",
      "#f5d55b",
      "#58d9a2",
      "#6ea9fa"
    ]
  },
  {
    "id": "gold",
    "name": "Тёплое золото",
    "colors": [
      "#ffe9ae",
      "#ffd382",
      "#fff3c7"
    ]
  },
  {
    "id": "redgreen",
    "name": "Еловая сказка",
    "colors": [
      "#f45c52",
      "#70dba1",
      "#ffba75",
      "#f45c52",
      "#70dba1"
    ]
  },
  {
    "id": "redgold",
    "name": "Рубин и золото",
    "colors": [
      "#ee6d60",
      "#ffd37b",
      "#fff0b8"
    ]
  },
  {
    "id": "winter",
    "name": "Ледяная ночь",
    "colors": [
      "#d5f7ff",
      "#78caff",
      "#c8a1ff",
      "#9bffe1"
    ]
  },
  {
    "id": "aurora",
    "name": "Полярное сияние",
    "colors": [
      "#63e9d0",
      "#8ca8ff",
      "#b790ff",
      "#72defc"
    ]
  },
  {
    "id": "purple",
    "name": "Фиолетовый вечер",
    "colors": [
      "#ce9dff",
      "#a58bfa",
      "#e5cbff",
      "#ffd591"
    ]
  },
  {
    "id": "candy",
    "name": "Сахарная трость",
    "colors": [
      "#ff7895",
      "#ff5c67",
      "#fff2dd",
      "#ff9db4"
    ]
  },
  {
    "id": "warm",
    "name": "Мандариновый чай",
    "colors": [
      "#ffd48c",
      "#ea8a75",
      "#fde4aa",
      "#80cfa0"
    ]
  },
  {
    "id": "rainbow",
    "name": "Радуга",
    "colors": [
      "#ff7f86",
      "#ffd580",
      "#f5f3a2",
      "#82e4b0",
      "#80c9ff",
      "#bfa1ff"
    ]
  },
  {
    "id": "dragon",
    "name": "Белый Дракон",
    "colors": [
      "#f5fdff",
      "#dce8f8",
      "#a5d7ff",
      "#ffe3a8"
    ]
  }
] as const;
export type GarlandPalette = "original" | typeof holidayPalettes[number]["id"];
