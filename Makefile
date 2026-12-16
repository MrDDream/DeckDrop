VERSION := $(shell node -p "require('./package.json').version")
ZIP := out/DeckDrop-v$(VERSION).zip

.PHONY: zip install web page backend plugin test test-serveurs e2e demo demo-stop captures clean

# Construit le ZIP à installer depuis Decky.
zip: web backend plugin
	python3 scripts/paquet.py $(ZIP)

install:
	pnpm install --frozen-lockfile
	cd web && pnpm install --frozen-lockfile
	cd tests && pnpm install --frozen-lockfile

web:
	cd web && pnpm run build

# Démo publique : la vraie interface avec un faux Deck, sans serveur.
page:
	cd web && pnpm run check && pnpm exec vite build --config vite.page.config.ts

backend: web
	$(MAKE) -C backend VERSION=$(VERSION)

plugin:
	pnpm run check
	pnpm run build

test: backend plugin
	$(MAKE) -C backend test
	DECKDROP_SANS_MAJ=1 python3 tests/test_main.py

# Teste les connexions contre de vrais serveurs, dans des conteneurs.
test-serveurs:
	docker compose -f tests/serveurs.yml up -d
	cd backend/src && DECKDROP_SERVEURS=1 go test -count=1 ./internal/remote

e2e: backend page
	cd tests && pnpm exec playwright test

# Faux Steam Deck dans un conteneur : seuls ses propres fichiers sont visibles.
demo: web
	cd backend/src && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -tags demo -ldflags='-s -w -X main.version=$(VERSION)-demo' -o ../out/deckdropd-demo ./cmd/deckdropd
	docker compose -f tests/serveurs.yml up -d sftp
	cd web && pnpm exec vite build --config vite.demo.config.ts
	-docker rm -f deckdrop-demo 2>/dev/null
	docker run -d --rm --init --name deckdrop-demo --network host --hostname steamdeck \
		--user 1000:1000 --read-only --cap-drop ALL --security-opt no-new-privileges --memory 2g --pids-limit 200 \
		--tmpfs /home/deck:uid=1000,gid=1000,size=1g $(if $(filter non,$(CARTE)),,--tmpfs /run/media/deck/$(if $(filter en,$(LANGUE)),SDCard,CarteSD):uid=1000,gid=1000,size=256m) \
		--tmpfs /tmp:uid=1000,gid=1000,exec,size=64m -e LANGUE=$(LANGUE) \
		-v $(CURDIR)/backend/out/deckdropd-demo:/demo/deckdropd:ro \
		-v $(CURDIR)/scripts/demo.mjs:/demo/demo.mjs:ro \
		-v $(CURDIR)/scripts/demo.webm:/demo/demo.webm:ro \
		-v $(CURDIR)/out/demo:/demo/panneau:ro \
		node:24-alpine node /demo/demo.mjs

# Images du README et de la page du projet, en anglais puis en français.
captures:
	$(MAKE) demo LANGUE=en && sleep 5 && node scripts/captures.mjs en
	$(MAKE) demo && sleep 5 && node scripts/captures.mjs fr

demo-stop:
	docker stop deckdrop-demo
	docker compose -f tests/serveurs.yml down

clean:
	rm -rf dist out backend/out
