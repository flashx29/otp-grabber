.PHONY: help dev build prod zip zip-firefox test

help:
	@echo "make build        dev build      -> .output/chrome-mv3       (ID njmnpmipcpkpghhghhigfkmpdbmfacpc)"
	@echo "make prod         store-ID build -> .output/chrome-mv3-prod  (ID illbcbkjbmjkjgmnglihfmeihhgnhfkl)"
	@echo "make zip          Chrome Web Store upload zip (no key)"
	@echo "make zip-firefox  Firefox Add-ons zip + sources zip"
	@echo "make test         unit tests + type check"

dev:
	pnpm dev

build:
	pnpm build

# Same code, ID and Outlook redirect URI as the published extension, for 1:1 testing.
# Load .output/chrome-mv3-prod unpacked; remove the store version first (same ID).
prod:
	OTPG_PROD=1 pnpm build
	@echo "Load unpacked: $(CURDIR)/.output/chrome-mv3-prod"

zip:
	pnpm zip

zip-firefox:
	pnpm zip:firefox

test:
	pnpm test
	pnpm compile
