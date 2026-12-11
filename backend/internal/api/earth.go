package api

import (
	"io"
	"net/http"
	"time"
)

// A fixed allowlist provides readable images when OSS has no CORS headers.
func earthImage(client *http.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		filename := r.PathValue("filename")
		if (filename != "4k_marble.jpg" && filename != "22k_marble.jpg") || r.URL.RawQuery != "" {
			http.Error(w, "Invalid earth image path", http.StatusBadRequest)
			return
		}
		// The server's normal 10s write deadline is too short for a 30MB image.
		// Extend only this streaming route, leaving business API limits intact.
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(2 * time.Minute))
		req, err := http.NewRequestWithContext(r.Context(), r.Method, "https://felidae.oss-cn-beijing.aliyuncs.com/earth/"+filename, nil)
		if err != nil {
			http.Error(w, "Earth image unavailable", http.StatusBadGateway)
			return
		}
		response, err := client.Do(req)
		if err != nil {
			http.Error(w, "Earth image unavailable", http.StatusBadGateway)
			return
		}
		defer response.Body.Close()
		if response.StatusCode == http.StatusNotFound {
			http.NotFound(w, r)
			return
		}
		if response.StatusCode != http.StatusOK {
			http.Error(w, "Earth image unavailable", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Cache-Control", "public, max-age=86400")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if length := response.Header.Get("Content-Length"); length != "" {
			w.Header().Set("Content-Length", length)
		}
		if r.Method != http.MethodHead {
			_, _ = io.Copy(w, response.Body)
		}
	}
}

func registerEarthImages(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/earth/{filename}", earthImage(&http.Client{Timeout: 2 * time.Minute}))
}
