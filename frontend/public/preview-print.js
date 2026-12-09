window.addEventListener("message", (event) => {
  if (event.data === "gst-print") {
    window.print();
  }
});
