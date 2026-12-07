package api

import (
	"encoding/json"
	"log"
	"net/http"
)

type errorResponse struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

// WriteData is the success envelope for versioned business endpoints.
// Health and readiness keep their existing operational response shapes.
func WriteData(w http.ResponseWriter, status int, data any) {
	WriteJSON(w, status, struct {
		Data any `json:"data"`
	}{Data: data})
}

// WriteJSON encodes before writing headers so encoding failures do not produce
// a successful status with a partial response body.
func WriteJSON(w http.ResponseWriter, status int, value any) {
	body, err := json.Marshal(value)
	if err != nil {
		log.Printf("encode API response: %v", err)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("{\"error\":{\"code\":\"internal_error\",\"message\":\"Internal server error\"}}\n"))
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if _, err := w.Write(append(body, '\n')); err != nil {
		log.Printf("write API response: %v", err)
	}
}

func WriteError(w http.ResponseWriter, status int, code, message string) {
	var response errorResponse
	response.Error.Code = code
	response.Error.Message = message
	WriteJSON(w, status, response)
}
