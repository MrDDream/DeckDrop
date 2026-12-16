package httpapi

import (
	"bufio"
	"encoding/binary"
	"image"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"

	_ "golang.org/x/image/bmp"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	thumbSide   = 320
	thumbPixels = 80_000_000 // au-delà, décoder l'image demanderait trop de mémoire au Deck
	thumbFar    = 25 << 20   // une image d'un serveur est à télécharger en entier
)

// Deux vignettes à la fois : un dossier de captures ne doit pas ralentir un jeu.
var thumbSlots = make(chan struct{}, 2)

// thumb envoie une petite version d'une image. L'adresse contient la date du fichier :
// le navigateur peut donc garder la réponse.
func (a *API) thumb(w http.ResponseWriter, r *http.Request) {
	source := r.URL.Query().Get("src")
	e, content, ok := a.openContent(w, r, source, r.URL.Query().Get("path"))
	if !ok {
		return
	}
	defer content.Close()
	select {
	case thumbSlots <- struct{}{}:
		defer func() { <-thumbSlots }()
	case <-r.Context().Done():
		return
	}
	refuse := func() { fail(w, http.StatusUnsupportedMediaType, "no_preview", "pas de vignette pour ce fichier") }
	if _, far := content.(*distant); far && e.Size > thumbFar {
		refuse()
		return
	}
	info, kind, err := image.DecodeConfig(bufio.NewReader(content))
	if err != nil || info.Width <= 0 || info.Height <= 0 || int64(info.Width)*int64(info.Height) > thumbPixels {
		refuse()
		return
	}
	turn := 1
	if kind == "jpeg" {
		if _, err := content.Seek(0, io.SeekStart); err == nil {
			turn = orientation(bufio.NewReader(content))
		}
	}
	if _, err := content.Seek(0, io.SeekStart); err != nil {
		failWith(w, err)
		return
	}
	full, _, err := image.Decode(bufio.NewReaderSize(content, 1<<18))
	if err != nil {
		refuse()
		return
	}
	width, height := info.Width, info.Height
	if big := max(width, height); big > thumbSide {
		width, height = max(1, width*thumbSide/big), max(1, height*thumbSide/big)
	}
	small := image.NewRGBA(image.Rect(0, 0, width, height))
	draw.BiLinear.Scale(small, small.Bounds(), full, full.Bounds(), draw.Src, nil)
	small = rotate(small, turn)

	w.Header().Set("Cache-Control", "private, max-age=86400")
	if small.Opaque() {
		w.Header().Set("Content-Type", "image/jpeg")
		_ = jpeg.Encode(w, small, &jpeg.Options{Quality: 82})
		return
	}
	w.Header().Set("Content-Type", "image/png")
	_ = (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(w, small)
}

// orientation lit le sens noté par l'appareil photo (EXIF), de 1 à 8.
func orientation(r *bufio.Reader) int {
	head := make([]byte, 4)
	if _, err := io.ReadFull(r, head[:2]); err != nil {
		return 1
	}
	for range 20 {
		if _, err := io.ReadFull(r, head); err != nil || head[0] != 0xff || head[1] == 0xda {
			return 1
		}
		size := int(binary.BigEndian.Uint16(head[2:])) - 2
		if size < 0 {
			return 1
		}
		if head[1] != 0xe1 {
			if _, err := r.Discard(size); err != nil {
				return 1
			}
			continue
		}
		data := make([]byte, size)
		if _, err := io.ReadFull(r, data); err != nil {
			return 1
		}
		if size < 14 || string(data[:6]) != "Exif\x00\x00" {
			continue
		}
		return exifTurn(data[6:])
	}
	return 1
}

func exifTurn(tiff []byte) int {
	var order binary.ByteOrder = binary.LittleEndian
	if string(tiff[:2]) == "MM" {
		order = binary.BigEndian
	}
	at := int64(order.Uint32(tiff[4:]))
	if at+2 > int64(len(tiff)) {
		return 1
	}
	count := int64(order.Uint16(tiff[at:]))
	for i := range count {
		field := at + 2 + i*12
		if field+12 > int64(len(tiff)) {
			return 1
		}
		if order.Uint16(tiff[field:]) == 0x0112 {
			if v := int(order.Uint16(tiff[field+8:])); v >= 1 && v <= 8 {
				return v
			}
			return 1
		}
	}
	return 1
}

// rotate remet droite une image selon son orientation EXIF.
func rotate(in *image.RGBA, turn int) *image.RGBA {
	if turn == 1 {
		return in
	}
	w, h := in.Rect.Dx(), in.Rect.Dy()
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	if turn >= 5 {
		out = image.NewRGBA(image.Rect(0, 0, h, w))
	}
	for y := range h {
		for x := range w {
			var tx, ty int
			switch turn {
			case 2:
				tx, ty = w-1-x, y
			case 3:
				tx, ty = w-1-x, h-1-y
			case 4:
				tx, ty = x, h-1-y
			case 5:
				tx, ty = y, x
			case 6:
				tx, ty = h-1-y, x
			case 7:
				tx, ty = h-1-y, w-1-x
			case 8:
				tx, ty = y, w-1-x
			}
			out.SetRGBA(tx, ty, in.RGBAAt(x, y))
		}
	}
	return out
}
