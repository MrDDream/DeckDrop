package httpapi

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/url"
	"testing"
)

func TestVignettes(t *testing.T) {
	e := setup(t)
	e.login()
	get := func(p string) (int, string, image.Image) {
		w := e.do("GET", "/api/thumb?src=deck&path="+url.QueryEscape(p), nil, nil)
		img, _, _ := image.Decode(bytes.NewReader(w.Body.Bytes()))
		return w.Code, w.Header().Get("Content-Type"), img
	}
	red, blue := color.RGBA{255, 0, 0, 255}, color.RGBA{0, 0, 255, 255}
	photo := image.NewRGBA(image.Rect(0, 0, 1600, 800))
	for y := range 800 {
		for x := range 1600 {
			if x < 800 {
				photo.Set(x, y, red)
			} else {
				photo.Set(x, y, blue)
			}
		}
	}
	var b bytes.Buffer
	png.Encode(&b, photo)
	code, kind, img := get(e.write("photo.png", b.String()))
	if code != 200 || kind != "image/jpeg" || img.Bounds().Dx() != 320 || img.Bounds().Dy() != 160 {
		t.Fatal(code, kind, img)
	}

	// Photo prise en tenant le téléphone debout : le rouge passe en haut.
	b.Reset()
	jpeg.Encode(&b, photo, nil)
	exif := "\xff\xe1\x00\x22Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00\x00\x00\x00\x00"
	code, _, img = get(e.write("debout.jpg", b.String()[:2]+exif+b.String()[2:]))
	if code != 200 || img.Bounds().Dx() != 160 || img.Bounds().Dy() != 320 {
		t.Fatal(code, img.Bounds())
	}
	if r, _, bl, _ := img.At(80, 20).RGBA(); r < bl {
		t.Error("photo mal tournée")
	}

	clear := image.NewRGBA(image.Rect(0, 0, 40, 40))
	b.Reset()
	png.Encode(&b, clear)
	if code, kind, img = get(e.write("clair.png", b.String())); code != 200 || kind != "image/png" || img.Bounds().Dx() != 40 {
		t.Error(code, kind)
	}
	if code, _, _ = get(e.write("faux.png", "pas une image")); code != 415 {
		t.Error(code)
	}
	if code, _, _ = get(e.settings + "/deckdrop.json"); code == 200 {
		t.Error("réglages lisibles")
	}
}
