const slots = [
  {
    select: document.querySelector("#device-one"),
    video: document.querySelector("#video-one"),
    frame: document.querySelector("#frame-one"),
    placeholder: document.querySelector("#placeholder-one"),
    status: document.querySelector("#status-one"),
    message: document.querySelector("#message-one"),
    stream: null,
    selectionId: null,
    requestId: 0,
  },
  {
    select: document.querySelector("#device-two"),
    video: document.querySelector("#video-two"),
    frame: document.querySelector("#frame-two"),
    placeholder: document.querySelector("#placeholder-two"),
    status: document.querySelector("#status-two"),
    message: document.querySelector("#message-two"),
    stream: null,
    selectionId: null,
    requestId: 0,
  },
];

const deviceNote = document.querySelector("#device-note");
let cameras = [];
const deviceSessions = new Map();

function setMessage(slot, message, isError = false) {
  slot.message.textContent = message;
  slot.message.classList.toggle("error", isError);
}

function setStatus(slot, state) {
  slot.status.classList.toggle("is-live", state === "live");
  slot.status.classList.toggle("is-error", state === "error");
  const label = slot.status.querySelector(".status-text");
  label.textContent = state === "live" ? "LIVE" : state === "error" ? "ERROR" : "NOT CONNECTED";
}

function releaseSlotDevice(slot) {
  if (!slot.selectionId) return;

  const session = deviceSessions.get(slot.selectionId);
  slot.selectionId = null;
  if (!session) return;

  session.slots.delete(slot);
  if (session.slots.size > 0) return;

  if (session.stream) {
    session.stream.getTracks().forEach((track) => track.stop());
    if (deviceSessions.get(session.selectionId) === session) {
      deviceSessions.delete(session.selectionId);
    }
  } else {
    session.cancelWhenReady = true;
  }
}

function stopSlot(slot) {
  slot.requestId += 1;
  releaseSlotDevice(slot);
  slot.stream = null;
  slot.video.srcObject = null;
  slot.frame.classList.remove("is-active");
  setStatus(slot, "idle");
}

function endDeviceSession(session) {
  if (deviceSessions.get(session.selectionId) !== session) return;
  deviceSessions.delete(session.selectionId);
  for (const slot of session.slots) {
    slot.selectionId = null;
    slot.stream = null;
    slot.video.srcObject = null;
    slot.select.value = "";
    slot.frame.classList.remove("is-active");
    setStatus(slot, "error");
    setMessage(slot, "Camera disconnected", true);
  }
  session.slots.clear();
}

function watchDeviceSession(session) {
  session.stream.getVideoTracks()[0]?.addEventListener(
    "ended",
    () => endDeviceSession(session),
    { once: true },
  );
}

async function showDeviceStream(slot, session) {
  const stream = session.stream;
  slot.selectionId = session.selectionId;
  slot.stream = stream;
  slot.video.srcObject = stream;
  slot.frame.classList.add("is-active");
  setStatus(slot, "idle");
  setMessage(slot, "Camera stream received; starting preview...");

  const isCurrentStream = () => slot.stream === stream;
  slot.video.addEventListener("playing", () => {
    if (!isCurrentStream()) return;
    setStatus(slot, "live");
    setMessage(slot, stream.getVideoTracks()[0]?.label || "Camera connected");
  }, { once: true });
  slot.video.addEventListener("error", () => {
    if (!isCurrentStream()) return;
    setStatus(slot, "error");
    const detail = slot.video.error?.message || `media error ${slot.video.error?.code ?? "unknown"}`;
    setMessage(slot, `Video playback failed: ${detail}`, true);
  }, { once: true });

  try {
    await slot.video.play();
  } catch (error) {
    if (!isCurrentStream()) return;
    setStatus(slot, "error");
    setMessage(slot, `Video playback failed (${error.name}): ${error.message}`, true);
    throw error;
  }
}

function createDeviceSession(selectionId) {
  const camera = cameras.find((device) => device.selectionId === selectionId);
  if (!camera) throw new DOMException("The selected camera is no longer available.", "NotFoundError");
  if (!camera.deviceId && cameras.length > 1) {
    throw new Error("This browser does not expose camera IDs, so it cannot open this camera independently.");
  }

  const session = {
    selectionId,
    stream: null,
    pending: null,
    slots: new Set(),
    cancelWhenReady: false,
  };
  deviceSessions.set(selectionId, session);

  session.pending = navigator.mediaDevices.getUserMedia({
    audio: false,
    video: camera.deviceId ? { deviceId: { exact: camera.deviceId } } : true,
  }).then((stream) => {
    session.stream = stream;
    session.pending = null;
    if (session.cancelWhenReady || session.slots.size === 0) {
      stream.getTracks().forEach((track) => track.stop());
      if (deviceSessions.get(selectionId) === session) deviceSessions.delete(selectionId);
      return null;
    }
    watchDeviceSession(session);
    return stream;
  }).catch((error) => {
    session.pending = null;
    if (deviceSessions.get(selectionId) === session) deviceSessions.delete(selectionId);
    throw error;
  });

  return session;
}

function getErrorMessage(error) {
  if (error.name === "NotAllowedError" || error.name === "SecurityError") {
    return `Camera access was denied (${error.name}). Check this site's camera permission in browser settings.`;
  }
  if (error.name === "NotFoundError" || error.name === "OverconstrainedError") {
    return "This camera is no longer available. Refresh the device list and try again.";
  }
  if (error.name === "NotReadableError") {
    return "This camera is busy or could not be started. Close other apps using it.";
  }
  return `Could not start camera: ${error.message || error.name}`;
}

async function startSlot(slot, selectionId) {
  stopSlot(slot);
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus(slot, "error");
    setMessage(slot, "Camera capture is unavailable. Use HTTPS or localhost in a supported browser.", true);
    return;
  }

  setMessage(slot, "Connecting...");
  const requestId = slot.requestId;
  slot.selectionId = selectionId;

  try {
    let session = deviceSessions.get(selectionId);
    if (!session) session = createDeviceSession(selectionId);
    session.slots.add(slot);
    session.cancelWhenReady = false;

    if (!session.stream && !session.pending) {
      session = createDeviceSession(selectionId);
      session.slots.add(slot);
    }
    const stream = session.stream || await session.pending;
    if (!stream) return;

    if (requestId !== slot.requestId || slot.selectionId !== selectionId) return;

    await showDeviceStream(slot, session);
    await refreshDevicesForSession(session);
  } catch (error) {
    if (requestId !== slot.requestId) return;
    stopSlot(slot);
    slot.select.value = "";
    setStatus(slot, "error");
    setMessage(slot, getErrorMessage(error), true);
  }
}

function renderDevices() {
  const selectableCameras = cameras;
  for (const slot of slots) {
    const previousValue = slot.select.value;
    slot.select.replaceChildren();

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = selectableCameras.length
      ? "Select a camera..."
      : "No cameras found";
    slot.select.append(placeholder);

    selectableCameras.forEach((camera, cameraIndex) => {
      const option = document.createElement("option");
      option.value = camera.selectionId;
      option.textContent = camera.label || `camera ${cameraIndex + 1}`;
      slot.select.append(option);
    });

    slot.select.disabled = selectableCameras.length === 0;
    if (selectableCameras.some((camera) => camera.selectionId === previousValue)) {
      slot.select.value = previousValue;
    }
  }
}

async function refreshDevices() {
  let devices;
  try {
    devices = await navigator.mediaDevices.enumerateDevices();
  } catch (error) {
    console.error("[Camera Preview Lab] enumerateDevices() failed:", error);
    throw error;
  }

  console.groupCollapsed(`[Camera Preview Lab] enumerateDevices() returned ${devices.length} device(s)`);
  console.table(devices.map((device) => ({
    kind: device.kind,
    label: device.label,
    deviceId: device.deviceId,
    groupId: device.groupId,
  })));

  cameras = devices
    .filter((device) => device.kind === "videoinput")
    .map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label,
      selectionId: device.deviceId || `__camera-${index + 1}`,
    }));
  console.table(cameras.map((camera, index) => ({
    dropdownOption: index + 1,
    label: camera.label || `camera ${index + 1}`,
    deviceId: camera.deviceId,
    selectionId: camera.selectionId,
  })));
  console.groupEnd();
  renderDevices();
}

async function refreshDevicesForSession(session) {
  try {
    await refreshDevices();
  } catch (error) {
    deviceNote.textContent = `Preview is active, but the camera list could not be refreshed: ${error.message}`;
    return false;
  }

  const track = session.stream.getVideoTracks()[0];
  const settingsDeviceId = track?.getSettings().deviceId;
  const camera = cameras.find((device) => settingsDeviceId && device.deviceId === settingsDeviceId)
    || cameras.find((device) => device.label && device.label === track?.label)
    || (cameras.length === 1 ? cameras[0] : null);
  if (!camera) return true;

  if (!camera.label && track?.label) camera.label = track.label;
  if (session.selectionId !== camera.selectionId) {
    if (deviceSessions.get(session.selectionId) === session) {
      deviceSessions.delete(session.selectionId);
    }
    session.selectionId = camera.selectionId;
    deviceSessions.set(session.selectionId, session);
    for (const slot of session.slots) slot.selectionId = session.selectionId;
  }

  renderDevices();
  for (const slot of session.slots) slot.select.value = session.selectionId;
  return true;
}

async function loadDevices() {
  if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices?.enumerateDevices) {
    const message = "Camera capture is unavailable. Use HTTPS or localhost in a supported browser.";
    deviceNote.textContent = message;
    setStatus(slots[0], "error");
    setMessage(slots[0], message, true);
    return;
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("The browser returned no video track.");
    const settingsDeviceId = track.getSettings().deviceId;
    const sessionSelectionId = settingsDeviceId || "__initial-camera-stream__";
    const slot = slots[0];
    const session = {
      selectionId: sessionSelectionId,
      stream,
      pending: null,
      slots: new Set([slot]),
      cancelWhenReady: false,
    };

    stopSlot(slot);
    deviceSessions.set(sessionSelectionId, session);
    slot.selectionId = sessionSelectionId;
    slot.stream = stream;
    watchDeviceSession(session);
    await showDeviceStream(slot, session);
    stream = null;
    const refreshed = await refreshDevicesForSession(session);
    if (!refreshed) return;

    deviceNote.textContent = cameras.length
      ? "Select a camera below to start or change its preview."
      : "Camera is active, but this browser did not expose selectable camera IDs.";
  } catch (error) {
    if (stream && slots[0].stream === stream) {
      stopSlot(slots[0]);
    } else {
      stream?.getTracks().forEach((track) => track.stop());
    }
    setStatus(slots[0], "error");
    setMessage(slots[0], getErrorMessage(error), true);
    deviceNote.textContent = getErrorMessage(error);
    try {
      await refreshDevices();
    } catch (deviceError) {
      deviceNote.textContent += ` Camera list error: ${deviceError.message}`;
    }
  }
}

slots.forEach((slot) => {
  slot.select.addEventListener("change", () => {
    const deviceId = slot.select.value;
    if (deviceId) {
      startSlot(slot, deviceId);
    } else {
      stopSlot(slot);
      setMessage(slot, "No camera selected");
    }
  });
});

if (navigator.mediaDevices) {
  const handleDeviceChange = () => {
    refreshDevices().catch((error) => {
      deviceNote.textContent = `Could not refresh camera list: ${error.message}`;
    });
  };
  if (navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", handleDeviceChange);
  } else {
    navigator.mediaDevices.ondevicechange = handleDeviceChange;
  }
}

window.addEventListener("pagehide", () => {
  slots.forEach(stopSlot);
});

loadDevices();
