# Пробный запуск приёма фотографий

База патча — 37a6aa8c96c678e9afc427f09d9bcd31dc829bb5. Патч не содержит паролей. Для установки через Git с уже перенесёнными изменениями пропустите применение патча. Новый сервер добавит две таблицы при старте. Старые таблицы остаются на месте.

## 1. Передача с Windows

Замените демонстрационные логин и хост на свои локально. Откройте PowerShell в папке проекта. Введите пароль SSH только в терминале, если он потребуется.

```powershell
scp .\litera-photos.patch deploy@example.org:~/litera-photos.patch
ssh deploy@example.org
```

## 2. Проверка на Ubuntu

Выполняйте блоки по очереди. При ошибке остановитесь. Если git status показывает собственные изменения, сначала сохраните и сверяйте их отдельно. Ниже предполагается чистая рабочая копия.

```bash
cd /opt/print_contact
sudo git status --short
sudo git rev-parse HEAD
sudo git apply --check "$HOME/litera-photos.patch"
```

Если проверка прошла, сохраните копию данных сайта и конфигурации. Не отправляйте файлы с резервными копиями в чат.

```bash
backup="$HOME/litera-before-photos-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$backup" &&
sudo cp -p .env /etc/nginx/sites-enabled/productivum-testing.ru "$backup/" &&
sudo docker compose exec -T postgres pg_dump -U print_contact -Fc print_contact > "$backup/site.dump" &&
test -s "$backup/site.dump" &&
sudo git apply "$HOME/litera-photos.patch"
echo "$backup"
```

## 3. Доступ к облаку

Для теста используйте отдельную учётную запись Nextcloud с правом записи и достаточной квотой. Создайте для неё пароль приложения в настройках безопасности Nextcloud. В браузере откройте Nextcloud под этой же учётной записью для прямых переходов из админки. Папку «Литера» можно позже предоставить основной учётной записи через общий доступ.

```bash
sudo chmod 600 .env
sudo nano .env
```

Сохраните существующие параметры. Добавьте две строки, заменив значения реальным логином Nextcloud и паролем приложения. Не используйте отображаемое имя вместо логина.

```dotenv
NC_USER=login
NC_APP_PASSWORD=app-password
```

Проверьте сборку и доступ по HTTPS из одноразового контейнера. Работающие контейнеры пока не перезапускаются. Проверка запрашивает только свойства корневой папки.

```bash
sudo docker compose config --quiet &&
sudo docker compose build server client &&
sudo docker compose run --rm --no-deps -T server node --input-type=module < deploy/check-cloud.mjs
```

Ожидается `Nextcloud WebDAV HTTP 207`. При 401 проверьте логин и пароль приложения. При сетевой ошибке проверьте доступ контейнера к системному Nginx через host-gateway на порту 443. Не отключайте проверку сертификатов. Не переходите к запуску до успешной проверки.

## 4. Системный Nginx и запуск

В конфигурации /etc/nginx/sites-enabled/productivum-testing.ru внутри блока server с listen 443 рядом с location /api/ добавьте отдельной строкой

```nginx
include /opt/print_contact/deploy/photos.nginx.conf;
```

Это меняет лимит только для отправки одного файла. Существующий блок /api/ оставьте на месте.

```bash
sudo nano /etc/nginx/sites-enabled/productivum-testing.ru
sudo nginx -t &&
sudo systemctl reload nginx &&
sudo docker compose up -d --no-deps server client &&
sudo docker compose ps
```

При замене двух контейнеров возможен краткий перерыв. База и Nextcloud не перезапускаются.

## 5. Проверка без клиентских данных

1. В админке откройте «Фотографии», создайте галерею «Тест» без номера заказа. Скопируйте ссылку полностью, включая часть после #. Это ключ доступа. Проверьте, что при пересылке через Ozon он сохраняется.
2. В приватном окне выберите две разные тестовые фотографии JPEG, одну больше 1 МБ. Проверьте счётчик, открытие фото и повторный вход по ссылке.
3. Повторно выберите тот же файл, нажмите «Нет, пропустить». Должно остаться два фото. Повторите с «Да, оставить». Должно стать три. Откройте копию и удалите её.
4. Нажмите «Обновить» в админке. Проверьте папку в Nextcloud, количество и размер оригиналов. Дождитесь сообщения покупателя на Ozon перед закрытием реального заказа.
5. Закройте ссылку и перезагрузите страницу покупателя. Доступ должен прекратиться. Скачайте папку через Nextcloud. Удалите тестовую папку вручную только после проверки скачивания.

Закрытие необратимо. Оно удаляет записи файлов с миниатюрами в PostgreSQL, оставляя имя, номер заказа и путь в админке. Оригиналы удаляются вручную в облаке. Всегда закрывайте ссылку до ручного изменения папки, иначе счётчик сайта может разойтись с облаком. Восстановление уже открытых на устройстве изображений закрытие не контролирует.

## Откат приложения

Укажите сохранённый путь backup, если открыли новый терминал. Восстановите конфигурацию Nginx до удаления фрагмента include. Команды предполагают, что после установки не было других правок. При ошибке не продолжайте.

```bash
cd /opt/print_contact
sudo git apply --reverse --check "$HOME/litera-photos.patch" &&
sudo cp -p "$backup/productivum-testing.ru" /etc/nginx/sites-enabled/productivum-testing.ru &&
sudo nginx -t && sudo systemctl reload nginx &&
sudo git apply --reverse "$HOME/litera-photos.patch" &&
sudo cp -p "$backup/.env" .env &&
sudo chmod 600 .env &&
sudo docker compose up -d --build --no-deps server client
```

Откат сохраняет новые таблицы и файлы Nextcloud. Не восстанавливайте старый дамп поверх новых данных без отдельного плана восстановления.
