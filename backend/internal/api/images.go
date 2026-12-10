package api

import (
	"io"
	"net/http"
	"regexp"
	"time"
)

var photoFolder = regexp.MustCompile(`^[0-9]+$`)
var photoFilename = regexp.MustCompile(`^[1-9][0-9]*\.jpg$`)

// Only numeric photo paths on the fixed OSS origin can be fetched.
func speciesImage(client *http.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		folder, filename := r.PathValue("folder"), r.PathValue("filename")
		if !photoFolder.MatchString(folder) || !photoFilename.MatchString(filename) || len(folder) > 20 || len(filename) > 24 || r.URL.RawQuery != "" {
			http.Error(w, "Invalid photo path", http.StatusBadRequest)
			return
		}
		upstream := "https://felidae.oss-cn-beijing.aliyuncs.com/images/" + folder + "/" + filename
		req, err := http.NewRequestWithContext(r.Context(), r.Method, upstream, nil)
		if err != nil {
			http.Error(w, "Photo unavailable", http.StatusBadGateway)
			return
		}
		response, err := client.Do(req)
		if err != nil {
			http.Error(w, "Photo unavailable", http.StatusBadGateway)
			return
		}
		defer response.Body.Close()
		if response.StatusCode == http.StatusNotFound {
			http.NotFound(w, r)
			return
		}
		if response.StatusCode != http.StatusOK {
			http.Error(w, "Photo unavailable", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Cache-Control", "public, max-age=86400")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method != http.MethodHead {
			_, _ = io.Copy(w, response.Body)
		}
	}
}

func registerImages(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/images/{folder}/{filename}", speciesImage(&http.Client{Timeout: 20 * time.Second}))
}
