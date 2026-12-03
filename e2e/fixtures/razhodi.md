---
name: Разходи
description: Пази сметка на разходите ти.
recordTypes:
  - name: Разход
    fields:
      - { name: Описание, type: text, required: true }
      - { name: Сума, type: number, required: true }
      - { name: Дата, type: date, required: true }
      - name: Категория
        type: choice
        required: true
        options: [Храна, Сметки, Транспорт, Жилище, Здраве, Забавления, Дрехи, Подаръци, Други]
      - { name: Начин на плащане, type: choice, options: [В брой, Карта, Банков превод] }
      - { name: Бележка, type: text }
---

# Предназначение

- Да знам за какво харча.

# Инструкции

Когато потребителят каже, че е платил нещо, запиши разхода.

# Панел

Разходите за месеца, разпределението по категории и последните разходи.
