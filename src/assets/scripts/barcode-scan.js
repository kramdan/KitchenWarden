// Barcode entry on the stock page. Without this script the barcode field stays visible and the
// "Enter manually" and camera buttons stay hidden or inactive.
(function () {
  var enter = document.getElementById("enter-barcode");
  var field = document.getElementById("barcode-field");
  var button = document.getElementById("scan-barcode");
  var panel = document.getElementById("scan-panel");
  var input = document.getElementById("barcode-input");
  if (!input) {
    return;
  }

  // Enter in the barcode field runs the lookup instead of "Add food". The hidden lookup button sends it.
  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && input.form) {
      event.preventDefault();
      var lookup = document.getElementById("barcode-lookup");
      if (lookup) {
        input.form.requestSubmit(lookup);
      }
    }
  });

  // The field opens to the right of "Enter manually". It stays open when it already holds a value.
  if (enter && field) {
    enter.hidden = false;
    field.hidden = input.value === "";
    enter.addEventListener("click", function () {
      field.hidden = !field.hidden;
      if (!field.hidden) {
        input.focus();
      }
    });
  }

  if (!button || !panel) {
    return;
  }
  // Camera access needs a secure context (localhost or HTTPS) and the library must have loaded.
  if (typeof Quagga === "undefined" || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    button.hidden = true;
    return;
  }

  var running = false;

  function stop() {
    if (running) {
      Quagga.stop();
      running = false;
    }
    panel.innerHTML = "";
    panel.hidden = true;
    button.textContent = "Scan with camera";
  }

  function start() {
    panel.hidden = false;
    Quagga.init(
      {
        inputStream: {
          type: "LiveStream",
          target: panel,
          constraints: { facingMode: "environment" },
        },
        decoder: { readers: ["ean_reader", "ean_8_reader", "upc_reader", "upc_e_reader"] },
      },
      function (error) {
        if (error) {
          panel.textContent = "Camera not available. Type the barcode instead.";
          return;
        }
        Quagga.start();
        running = true;
        button.textContent = "Stop scanning";
      }
    );
  }

  // Registered once. Quagga keeps handlers across restarts.
  Quagga.onDetected(function (result) {
    var code = result && result.codeResult && result.codeResult.code;
    if (code && running) {
      input.value = code;
      if (field) {
        field.hidden = false;
      }
      stop();
    }
  });

  button.addEventListener("click", function () {
    if (running) {
      stop();
    } else {
      start();
    }
  });
})();
