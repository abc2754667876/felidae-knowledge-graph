package api

import (
	"io"
	"net/http"
	"time"
)

const backgroundMusicURL = "https://felidae.oss-cn-beijing.aliyuncs.com/sounds/bgm1.mp3"

// Fixed upstream: this endpoint cannot be used as an arbitrary URL proxy.
func backgroundMusic(client *http.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, backgroundMusicURL, nil)
		if err != nil {
			http.Error(w, "Audio unavailable", http.StatusBadGateway)
			return
		}
		response, err := client.Do(req)
		if err != nil {
			http.Error(w, "Audio unavailable", http.StatusBadGateway)
			return
		}
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			http.Error(w, "Audio unavailable", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Cache-Control", "public, max-age=86400")
		_, _ = io.Copy(w, response.Body)
	}
}

func registerAudio(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/audio/bgm", backgroundMusic(&http.Client{Timeout: 2 * time.Minute}))
}
