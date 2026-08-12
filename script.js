/* ============================================================
   PRESS & BIND — COMPLETE SCRIPT
   Images → PDF
   Word → PDF
   Documents → PDF
   PDF Merge
   PDF Split
   PDF Page Extraction
   Theme
   Clipboard Image
   Sorting
   Progress
   ============================================================ */

(() => {
  "use strict";

  /* ==========================================================
     HELPERS
     ========================================================== */

  const $ = (selector, context = document) =>
    context.querySelector(selector);

  const $$ = (selector, context = document) =>
    Array.from(context.querySelectorAll(selector));

  const state = {
    sessionCount: 0,
    cancelling: false,
    activeWorkspace: null
  };

  function uid() {
    return (
      "file_" +
      Date.now().toString(36) +
      "_" +
      Math.random().toString(36).slice(2)
    );
  }

  function extOf(filename) {
    const match = /\.([a-z0-9]+)$/i.exec(filename);
    return match ? match[1].toLowerCase() : "";
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;

    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }

    if (bytes < 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }

    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function safeFilename(name) {
    return (
      String(name)
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 180) || "document"
    );
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function downloadBytes(bytes, filename, type = "application/pdf") {
    const blob = new Blob([bytes], { type });
    downloadBlob(blob, filename);
  }


  /* ==========================================================
     TOAST
     ========================================================== */

  let toastTimer = null;

  function toast(message, isError = false) {
    const element = $("#toast");

    if (!element) return;

    element.textContent = message;

    element.classList.toggle("error", isError);
    element.classList.add("show");

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
      element.classList.remove("show");
    }, 3500);
  }


  /* ==========================================================
     SESSION COUNTER
     ========================================================== */

  function bumpTicket() {
  state.sessionCount++;

  const element = $("#ticketCount");

  if (!element) return;

  element.textContent =
    `Created ${state.sessionCount} PDF${state.sessionCount === 1 ? "" : "s"}`;

  element.classList.remove("bump");

  void element.offsetWidth;

  element.classList.add("bump");
}


  /* ==========================================================
     PROGRESS
     ========================================================== */

  function showProgress(label = "Preparing…", percent = 0) {
    const box = $("#conversionStatus");

    if (!box) return;

    box.hidden = false;

    const labelElement = $("#statusLabel");
    const percentElement = $("#statusPercent");
    const bar = $("#progressBar");

    if (labelElement) {
      labelElement.textContent = label;
    }

    if (percentElement) {
      percentElement.textContent =
        `${Math.round(percent)}%`;
    }

    if (bar) {
      bar.style.width =
        `${Math.max(0, Math.min(100, percent))}%`;
    }
  }

  function updateProgress(label, percent) {
    showProgress(label, percent);
  }

  function hideProgress() {
    const box = $("#conversionStatus");

    if (box) {
      box.hidden = true;
    }
  }


  /* ==========================================================
     TABS
     ========================================================== */

  function initTabs() {
    const tabs = $$(".tab");
    const panels = $$(".panel");

    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.tab;

        tabs.forEach((item) => {
          item.setAttribute(
            "aria-selected",
            item === tab ? "true" : "false"
          );
        });

        panels.forEach((panel) => {
          panel.hidden =
            panel.dataset.panel !== target;
        });
      });
    });
  }


  /* ==========================================================
     THEME
     ========================================================== */

  function initTheme() {
    const button = $("#themeToggle");

    if (!button) return;

    const saved =
      localStorage.getItem("pressBindTheme");

    if (saved === "dark") {
      document.body.classList.add("dark");
    }

    button.addEventListener("click", () => {
      document.body.classList.toggle("dark");

      const dark =
        document.body.classList.contains("dark");

      localStorage.setItem(
        "pressBindTheme",
        dark ? "dark" : "light"
      );
    });
  }


  /* ==========================================================
     GENERIC FILE QUEUE
     ========================================================== */

  class FileQueue {

    constructor(options) {
      this.name = options.name;
      this.accept = options.accept;

      this.items = [];

      this.dropzone =
        $(`#${options.dropzoneId}`);

      this.input =
        $(`#${options.inputId}`);

      this.list =
        $(`#${options.listId}`);

      this.convertButton =
        $(`#${options.convertBtnId}`);

      this.clearButton =
        $(`#${options.clearBtnId}`);

      this.countElement =
        $(`#${options.countId}`);

      this.bind();
      this.render();
    }


    bind() {

      if (!this.dropzone || !this.input) {
        return;
      }


      const openFilePicker = () => {
        if (!state.cancelling) {
          this.input.click();
        }
      };


      this.dropzone.addEventListener(
        "click",
        openFilePicker
      );


      this.dropzone.addEventListener(
        "keydown",
        (event) => {

          if (
            event.key === "Enter" ||
            event.key === " "
          ) {

            event.preventDefault();

            openFilePicker();
          }
        }
      );


      this.input.addEventListener(
        "change",
        () => {

          this.addFiles(
            Array.from(this.input.files || [])
          );

          this.input.value = "";
        }
      );


      ["dragenter", "dragover"].forEach(
        (eventName) => {

          this.dropzone.addEventListener(
            eventName,
            (event) => {

              event.preventDefault();
              event.stopPropagation();

              this.dropzone.classList.add(
                "dragover"
              );
            }
          );
        }
      );


      ["dragleave", "drop"].forEach(
        (eventName) => {

          this.dropzone.addEventListener(
            eventName,
            (event) => {

              event.preventDefault();
              event.stopPropagation();

              this.dropzone.classList.remove(
                "dragover"
              );
            }
          );
        }
      );


      this.dropzone.addEventListener(
        "drop",
        (event) => {

          this.addFiles(
            Array.from(
              event.dataTransfer.files || []
            )
          );
        }
      );


      if (this.clearButton) {

        this.clearButton.addEventListener(
          "click",
          () => this.clear()
        );
      }


      if (this.convertButton) {

        this.convertButton.addEventListener(
          "click",
          () => this.convert()
        );
      }
    }


    addFiles(files) {

      if (!files.length) return;

      let added = 0;
      let rejected = 0;

      files.forEach((file) => {

        const extension =
          extOf(file.name);

        if (
          !this.accept.includes(
            extension
          )
        ) {

          rejected++;
          return;
        }


        this.items.push({
          id: uid(),
          file,
          status: "queued",
          blob: null,
          outName: "",
          message: ""
        });

        added++;
      });


      if (rejected) {

        toast(
          `${rejected} unsupported file${
            rejected > 1 ? "s" : ""
          } skipped.`,
          true
        );
      }


      if (added) {

        this.render();

        toast(
          `${added} file${
            added > 1 ? "s" : ""
          } added.`
        );
      }
    }


    remove(id) {

      this.items =
        this.items.filter(
          item => item.id !== id
        );

      this.render();
    }


    clear() {

      this.items = [];

      this.render();

      toast(
        `${this.name} list cleared.`
      );
    }


    sortByName() {

      this.items.sort(
        (a, b) =>
          a.file.name.localeCompare(
            b.file.name,
            undefined,
            {
              numeric: true,
              sensitivity: "base"
            }
          )
      );

      this.render();
    }


    setStatus(id, status, extra = {}) {

      const item =
        this.items.find(
          item => item.id === id
        );

      if (!item) return;

      Object.assign(
        item,
        {
          status,
          ...extra
        }
      );

      this.render();
    }


    async convert() {

      if (!this.items.length) return;

      if (this.name === "images") {
        await convertImages(this);
        return;
      }

      if (this.name === "word") {
        await convertWord(this);
        return;
      }

      if (this.name === "documents") {
        await convertDocuments(this);
      }
    }


    render() {

      const hasItems =
        this.items.length > 0;


      if (this.convertButton) {
        this.convertButton.disabled =
          !hasItems;
      }


      if (this.clearButton) {
        this.clearButton.disabled =
          !hasItems;
      }


      if (this.countElement) {
        this.countElement.textContent =
          `${this.items.length} file${
            this.items.length === 1
              ? ""
              : "s"
          }`;
      }


      if (!this.list) return;


      this.list.innerHTML = "";


      this.items.forEach(
        (item, index) => {

          const row =
            document.createElement("li");

          row.className =
            "file-row";


          const icon =
            document.createElement("div");

          icon.className =
            "file-icon";

          icon.textContent =
            extOf(item.file.name)
              .toUpperCase();


          const meta =
            document.createElement("div");

          meta.className =
            "file-meta";


          const name =
            document.createElement("div");

          name.className =
            "file-name";

          name.textContent =
            item.file.name;

          name.title =
            item.file.name;


          const sub =
            document.createElement("div");

          sub.className =
            "file-sub";


          if (item.status === "error") {

            sub.textContent =
              item.message ||
              "Conversion failed.";

          } else {

            sub.textContent =
              formatBytes(
                item.file.size
              );
          }


          meta.append(
            name,
            sub
          );


          const status =
            document.createElement("div");

          status.className =
            "file-status";


          const badge =
            document.createElement("span");

          badge.className =
            `status-badge ${item.status}`;


          const statusText = {
            queued: "Queued",
            converting: "Converting…",
            done: "PDF ready",
            error: "Error"
          };


          badge.textContent =
            statusText[
              item.status
            ] || "Queued";


          if (
            item.status === "done" &&
            item.justFinished
          ) {

            badge.classList.add(
              "stamp-animate"
            );

            item.justFinished = false;
          }


          status.appendChild(
            badge
          );


          if (
            item.status === "done" &&
            item.blob
          ) {

            const download =
              document.createElement(
                "button"
              );

            download.type = "button";

            download.className =
              "file-download";

            download.textContent =
              "Download";

            download.addEventListener(
              "click",
              () =>
                downloadBlob(
                  item.blob,
                  item.outName
                )
            );

            status.appendChild(
              download
            );
          }


          const remove =
            document.createElement(
              "button"
            );

          remove.type = "button";

          remove.className =
            "file-remove";

          remove.title =
            "Remove file";

          remove.setAttribute(
            "aria-label",
            "Remove file"
          );

          remove.textContent =
            "✕";


          remove.addEventListener(
            "click",
            () =>
              this.remove(
                item.id
              )
          );


          status.appendChild(
            remove
          );


          row.append(
            icon,
            meta,
            status
          );


          this.list.appendChild(
            row
          );
        }
      );
    }
  }


  /* ==========================================================
     IMAGE HELPERS
     ========================================================== */

  function loadImage(file) {

    return new Promise(
      (resolve, reject) => {

        const url =
          URL.createObjectURL(file);

        const image =
          new Image();

        image.onload = () => {

          URL.revokeObjectURL(
            url
          );

          resolve(image);
        };


        image.onerror = () => {

          URL.revokeObjectURL(
            url
          );

          reject(
            new Error(
              "Image could not be loaded."
            )
          );
        };


        image.src = url;
      }
    );
  }


  function imageToDataURL(
    image,
    quality
  ) {

    const canvas =
      document.createElement(
        "canvas"
      );


    canvas.width =
      image.naturalWidth;

    canvas.height =
      image.naturalHeight;


    const context =
      canvas.getContext("2d");


    context.fillStyle =
      "#ffffff";

    context.fillRect(
      0,
      0,
      canvas.width,
      canvas.height
    );


    context.drawImage(
      image,
      0,
      0
    );


    return {
      dataUrl:
        canvas.toDataURL(
          "image/jpeg",
          quality
        ),

      width:
        image.naturalWidth,

      height:
        image.naturalHeight
    };
  }


  /* ==========================================================
     IMAGE → PDF
     ========================================================== */

  async function convertImages(queue) {

    if (
      !window.jspdf ||
      !window.jspdf.jsPDF
    ) {

      toast(
        "jsPDF library could not load.",
        true
      );

      return;
    }


    const pageSize =
      $("#opt-images-pagesize")?.value ||
      "a4";


    const orientationOption =
      $("#opt-images-orientation")?.value ||
      "auto";


    const margin =
      Number(
        $("#opt-images-margin")?.value ||
        10
      );


    const quality =
      Number(
        $("#opt-images-quality")?.value ||
        0.8
      );


    const combine =
      $("#opt-images-combine")?.checked ??
      true;


    const pending =
      queue.items.filter(
        item =>
          item.status !== "done"
      );


    if (!pending.length) return;


    state.cancelling = false;

    showProgress(
      "Preparing images…",
      0
    );


    try {

      if (combine) {

        await convertImagesCombined(
          queue,
          pending,
          pageSize,
          orientationOption,
          margin,
          quality
        );

      } else {

        await convertImagesSeparate(
          queue,
          pending,
          pageSize,
          orientationOption,
          margin,
          quality
        );
      }

    } catch (error) {

      console.error(error);

      toast(
        "Image conversion failed.",
        true
      );

    } finally {

      state.cancelling = false;

      setTimeout(
        hideProgress,
        700
      );
    }
  }


  async function convertImagesCombined(
    queue,
    items,
    pageSize,
    orientationOption,
    margin,
    quality
  ) {

    const {
      jsPDF
    } = window.jspdf;


    let pdf = null;

    let successCount = 0;


    for (
      let index = 0;
      index < items.length;
      index++
    ) {

      if (state.cancelling) {
        break;
      }


      const item =
        items[index];


      updateProgress(
        `Processing image ${
          index + 1
        } of ${items.length}…`,
        (index / items.length) * 90
      );


      queue.setStatus(
        item.id,
        "converting"
      );


      try {

        const image =
          await loadImage(
            item.file
          );


        const imageData =
          imageToDataURL(
            image,
            quality
          );


        const orientation =
          getImageOrientation(
            imageData.width,
            imageData.height,
            orientationOption
          );


        const format =
          pageSize === "fit"
            ? [
                imageData.width *
                  0.264583,
                imageData.height *
                  0.264583
              ]
            : pageSize;


        if (!pdf) {

          pdf =
            new jsPDF({
              orientation,
              unit: "mm",
              format,
              compress: true
            });

        } else {

          pdf.addPage(
            format,
            orientation
          );
        }


        placeImage(
          pdf,
          imageData.dataUrl,
          imageData.width,
          imageData.height,
          pageSize,
          margin
        );


        successCount++;

      } catch (error) {

        queue.setStatus(
          item.id,
          "error",
          {
            message:
              error.message
          }
        );
      }
    }


    if (
      pdf &&
      successCount > 0
    ) {

      const blob =
        pdf.output("blob");


      const outputName =
        `press-and-bind-images-${dateStamp()}.pdf`;


      items.forEach(
        item => {

          if (
            item.status !==
            "error"
          ) {

            item.blob =
              blob;

            item.outName =
              outputName;

            item.justFinished =
              true;

            item.status =
              "done";
          }
        }
      );


      queue.render();

      bumpTicket();


      updateProgress(
        "PDF created successfully.",
        100
      );


      toast(
        `Combined ${successCount} image${
          successCount === 1
            ? ""
            : "s"
        } into one PDF.`
      );
    }
  }


  async function convertImagesSeparate(
    queue,
    items,
    pageSize,
    orientationOption,
    margin,
    quality
  ) {

    const {
      jsPDF
    } = window.jspdf;


    for (
      let index = 0;
      index < items.length;
      index++
    ) {

      if (state.cancelling) {
        break;
      }


      const item =
        items[index];


      updateProgress(
        `Converting image ${
          index + 1
        } of ${items.length}…`,
        (index / items.length) * 90
      );


      queue.setStatus(
        item.id,
        "converting"
      );


      try {

        const image =
          await loadImage(
            item.file
          );


        const data =
          imageToDataURL(
            image,
            quality
          );


        const orientation =
          getImageOrientation(
            data.width,
            data.height,
            orientationOption
          );


        const format =
          pageSize === "fit"
            ? [
                data.width *
                  0.264583,
                data.height *
                  0.264583
              ]
            : pageSize;


        const pdf =
          new jsPDF({
            orientation,
            unit: "mm",
            format,
            compress: true
          });


        placeImage(
          pdf,
          data.dataUrl,
          data.width,
          data.height,
          pageSize,
          margin
        );


        item.blob =
          pdf.output("blob");


        item.outName =
          safeFilename(
            item.file.name.replace(
              /\.[^.]+$/,
              ""
            ) + ".pdf"
          );


        item.status =
          "done";

        item.justFinished =
          true;


        queue.render();


        bumpTicket();

      } catch (error) {

        queue.setStatus(
          item.id,
          "error",
          {
            message:
              error.message
          }
        );
      }
    }


    toast(
      "Image conversion completed."
    );


    updateProgress(
      "Finished.",
      100
    );
  }


  function getImageOrientation(
    width,
    height,
    option
  ) {

    if (option === "portrait") {
      return "portrait";
    }

    if (option === "landscape") {
      return "landscape";
    }

    return width >= height
      ? "landscape"
      : "portrait";
  }


  function placeImage(
    pdf,
    dataUrl,
    imageWidth,
    imageHeight,
    pageSize,
    margin
  ) {

    const pageWidth =
      pdf.internal.pageSize.getWidth();

    const pageHeight =
      pdf.internal.pageSize.getHeight();


    if (pageSize === "fit") {

      pdf.addImage(
        dataUrl,
        "JPEG",
        0,
        0,
        pageWidth,
        pageHeight,
        undefined,
        "FAST"
      );

      return;
    }


    const usableWidth =
      pageWidth -
      margin * 2;

    const usableHeight =
      pageHeight -
      margin * 2;


    const ratio =
      Math.min(
        usableWidth / imageWidth,
        usableHeight / imageHeight
      );


    const width =
      imageWidth * ratio;

    const height =
      imageHeight * ratio;


    const x =
      (pageWidth - width) / 2;

    const y =
      (pageHeight - height) / 2;


    pdf.addImage(
      dataUrl,
      "JPEG",
      x,
      y,
      width,
      height,
      undefined,
      "FAST"
    );
  }


  /* ==========================================================
     WORD → PDF
     ========================================================== */

  async function convertWord(queue) {

    if (!window.mammoth) {

      toast(
        "Mammoth library could not load.",
        true
      );

      return;
    }


    const pageSize =
      $("#opt-word-pagesize")?.value ||
      "a4";


    const margin =
      Number(
        $("#opt-word-margin")?.value ||
        20
      );


    const quality =
      Number(
        $("#opt-word-quality")?.value ||
        1.5
      );


    const pending =
      queue.items.filter(
        item =>
          item.status !== "done"
      );


    if (!pending.length) return;


    state.cancelling = false;


    try {

      for (
        let index = 0;
        index < pending.length;
        index++
      ) {

        if (state.cancelling) {
          break;
        }


        const item =
          pending[index];


        updateProgress(
          `Reading Word document ${
            index + 1
          } of ${pending.length}…`,
          (index / pending.length) * 90
        );


        queue.setStatus(
          item.id,
          "converting"
        );


        try {

          const buffer =
            await item.file.arrayBuffer();


          const result =
            await window.mammoth.convertToHtml(
              {
                arrayBuffer:
                  buffer
              }
            );


          const blob =
            await htmlToPdfBlob(
              result.value,
              {
                pageSize,
                margin,
                scale: quality
              }
            );


          item.blob =
            blob;


          item.outName =
            safeFilename(
              item.file.name.replace(
                /\.docx$/i,
                ""
              ) + ".pdf"
            );


          item.status =
            "done";

          item.justFinished =
            true;


          queue.render();

          bumpTicket();

        } catch (error) {

          console.error(error);

          queue.setStatus(
            item.id,
            "error",
            {
              message:
                "Could not convert this Word file."
            }
          );
        }
      }


      updateProgress(
        "Word conversion complete.",
        100
      );


      toast(
        "Word conversion completed."
      );

    } finally {

      setTimeout(
        hideProgress,
        800
      );
    }
  }


  /* ==========================================================
     DOCUMENTS → PDF
     ========================================================== */

  async function convertDocuments(queue) {

    const pageSize =
      $("#opt-docs-pagesize")?.value ||
      "a4";


    const margin =
      Number(
        $("#opt-docs-margin")?.value ||
        20
      );


    const fontSize =
      Number(
        $("#opt-docs-fontsize")?.value ||
        14
      );


    const pageNumbers =
      $("#opt-docs-page-numbers")?.checked ??
      true;


    const pending =
      queue.items.filter(
        item =>
          item.status !== "done"
      );


    if (!pending.length) return;


    state.cancelling = false;


    try {

      for (
        let index = 0;
        index < pending.length;
        index++
      ) {

        if (state.cancelling) {
          break;
        }


        const item =
          pending[index];


        updateProgress(
          `Converting document ${
            index + 1
          } of ${pending.length}…`,
          (index / pending.length) * 90
        );


        queue.setStatus(
          item.id,
          "converting"
        );


        try {

          const html =
            await documentFileToHTML(
              item.file,
              fontSize
            );


          const blob =
            await htmlToPdfBlob(
              html,
              {
                pageSize,
                margin,
                pageNumbers,
                fontSize
              }
            );


          item.blob =
            blob;


          item.outName =
            safeFilename(
              item.file.name.replace(
                /\.[^.]+$/,
                ""
              ) + ".pdf"
            );


          item.status =
            "done";

          item.justFinished =
            true;


          queue.render();

          bumpTicket();

        } catch (error) {

          console.error(error);

          queue.setStatus(
            item.id,
            "error",
            {
              message:
                "Could not convert this document."
            }
          );
        }
      }


      updateProgress(
        "Document conversion complete.",
        100
      );


      toast(
        "Document conversion completed."
      );

    } finally {

      setTimeout(
        hideProgress,
        800
      );
    }
  }


  async function documentFileToHTML(
    file,
    fontSize
  ) {

    const extension =
      extOf(file.name);


    const text =
      await file.text();


    if (
      extension === "html" ||
      extension === "htm"
    ) {

      return sanitizeHTML(
        text
      );
    }


    if (
      extension === "md" ||
      extension === "markdown"
    ) {

      return markdownToHTML(
        text
      );
    }


    return `
      <div style="
        font-family: Arial, sans-serif;
        font-size: ${fontSize}px;
        line-height: 1.65;
        white-space: pre-wrap;
        word-break: break-word;
      ">${escapeHTML(text)}</div>
    `;
  }


  /* ==========================================================
     HTML → PDF
     ========================================================== */

  async function htmlToPdfBlob(
    html,
    options = {}
  ) {

    const {
      pageSize = "a4",
      margin = 20,
      scale = 1.5,
      pageNumbers = false,
      fontSize = 14
    } = options;


    if (!window.html2canvas) {

      throw new Error(
        "html2canvas library not available."
      );
    }


    const surface =
      $("#renderSurface");


    if (!surface) {

      throw new Error(
        "Render surface not found."
      );
    }


    surface.innerHTML = `
      <div
        class="doc-content"
        style="
          font-size:${fontSize}px;
          padding:0;
          background:#ffffff;
          color:#111111;
        "
      >
        ${html}
      </div>
    `;


    await waitForImages(
      surface
    );


    await new Promise(
      resolve =>
        requestAnimationFrame(
          () =>
            requestAnimationFrame(
              resolve
            )
        )
    );


    const canvas =
      await window.html2canvas(
        surface,
        {
          scale:
            Math.min(
              2,
              Number(scale) || 1.5
            ),

          backgroundColor:
            "#ffffff",

          useCORS: true,

          logging: false
        }
      );


    surface.innerHTML = "";


    const {
      jsPDF
    } = window.jspdf;


    const pdf =
      new jsPDF({
        unit: "mm",
        format: pageSize,
        orientation: "portrait",
        compress: true
      });


    const pageWidth =
      pdf.internal.pageSize.getWidth();

    const pageHeight =
      pdf.internal.pageSize.getHeight();


    const contentWidth =
      pageWidth -
      margin * 2;

    const contentHeight =
      pageHeight -
      margin * 2;


    const pixelsPerMM =
      canvas.width /
      contentWidth;


    const pageHeightPixels =
      Math.floor(
        contentHeight *
        pixelsPerMM
      );


    let offset =
      0;

    let pageIndex =
      0;


    while (
      offset <
      canvas.height
    ) {

      const sliceHeight =
        Math.min(
          pageHeightPixels,
          canvas.height -
            offset
        );


      const pageCanvas =
        document.createElement(
          "canvas"
        );


      pageCanvas.width =
        canvas.width;

      pageCanvas.height =
        sliceHeight;


      const context =
        pageCanvas.getContext(
          "2d"
        );


      context.fillStyle =
        "#ffffff";

      context.fillRect(
        0,
        0,
        pageCanvas.width,
        pageCanvas.height
      );


      context.drawImage(
        canvas,

        0,
        offset,

        canvas.width,
        sliceHeight,

        0,
        0,

        canvas.width,
        sliceHeight
      );


      const image =
        pageCanvas.toDataURL(
          "image/jpeg",
          0.94
        );


      if (pageIndex > 0) {
        pdf.addPage();
      }


      const renderedHeight =
        sliceHeight /
        pixelsPerMM;


      pdf.addImage(
        image,
        "JPEG",
        margin,
        margin,
        contentWidth,
        renderedHeight,
        undefined,
        "FAST"
      );


      if (
        pageNumbers
      ) {

        pdf.setFontSize(8);

        pdf.setTextColor(
          100
        );


        pdf.text(
          `Page ${
            pageIndex + 1
          }`,
          pageWidth / 2,
          pageHeight - 7,
          {
            align: "center"
          }
        );
      }


      offset +=
        sliceHeight;

      pageIndex++;
    }


    return pdf.output(
      "blob"
    );
  }


  /* ==========================================================
     MARKDOWN
     ========================================================== */

  function markdownToHTML(
    markdown
  ) {

    let text =
      escapeHTML(markdown);


    text =
      text.replace(
        /^###### (.+)$/gm,
        "<h6>$1</h6>"
      );

    text =
      text.replace(
        /^##### (.+)$/gm,
        "<h5>$1</h5>"
      );

    text =
      text.replace(
        /^#### (.+)$/gm,
        "<h4>$1</h4>"
      );

    text =
      text.replace(
        /^### (.+)$/gm,
        "<h3>$1</h3>"
      );

    text =
      text.replace(
        /^## (.+)$/gm,
        "<h2>$1</h2>"
      );

    text =
      text.replace(
        /^# (.+)$/gm,
        "<h1>$1</h1>"
      );


    text =
      text.replace(
        /\*\*(.+?)\*\*/g,
        "<strong>$1</strong>"
      );


    text =
      text.replace(
        /\*(.+?)\*/g,
        "<em>$1</em>"
      );


    text =
      text.replace(
        /`(.+?)`/g,
        "<code>$1</code>"
      );


    const lines =
      text.split("\n");


    let output =
      "";

    let inList =
      false;


    lines.forEach(
      line => {

        if (
          /^[-*] /.test(
            line
          )
        ) {

          if (!inList) {

            output +=
              "<ul>";

            inList =
              true;
          }


          output +=
            `<li>${
              line.replace(
                /^[-*] /,
                ""
              )
            }</li>`;

        } else {

          if (inList) {

            output +=
              "</ul>";

            inList =
              false;
          }


          if (
            line.trim()
          ) {

            output +=
              `<p>${line}</p>`;
          }
        }
      }
    );


    if (inList) {
      output += "</ul>";
    }


    return output;
  }


  /* ==========================================================
     HTML SANITIZATION
     ========================================================== */

  function sanitizeHTML(html) {

    const parser =
      new DOMParser();


    const doc =
      parser.parseFromString(
        html,
        "text/html"
      );


    doc
      .querySelectorAll(
        "script, iframe, object, embed, form, input, button, textarea, select"
      )
      .forEach(
        element =>
          element.remove()
      );


    doc
      .querySelectorAll("*")
      .forEach(
        element => {

          Array.from(
            element.attributes
          ).forEach(
            attribute => {

              const name =
                attribute.name
                  .toLowerCase();


              const value =
                attribute.value
                  .trim()
                  .toLowerCase();


              if (
                name.startsWith("on")
              ) {

                element.removeAttribute(
                  attribute.name
                );
              }


              if (
                (
                  name === "href" ||
                  name === "src"
                ) &&
                value.startsWith(
                  "javascript:"
                )
              ) {

                element.removeAttribute(
                  attribute.name
                );
              }
            }
          );
        }
      );


    return (
      doc.body?.innerHTML ||
      ""
    );
  }


  function escapeHTML(
    value
  ) {

    return String(value)
      .replace(
        /&/g,
        "&amp;"
      )
      .replace(
        /</g,
        "&lt;"
      )
      .replace(
        />/g,
        "&gt;"
      )
      .replace(
        /"/g,
        "&quot;"
      )
      .replace(
        /'/g,
        "&#039;"
      );
  }


  async function waitForImages(
    container
  ) {

    const images =
      $$(
        "img",
        container
      );


    await Promise.all(
      images.map(
        image =>
          new Promise(
            resolve => {

              if (
                image.complete
              ) {

                resolve();

              } else {

                image.onload =
                  resolve;

                image.onerror =
                  resolve;
              }
            }
          )
      )
    );
  }


  /* ==========================================================
     CLIPBOARD IMAGE
     ========================================================== */

  function initClipboard(
    imageQueue
  ) {

    const button =
      $("#paste-image");


    if (!button) return;


    button.addEventListener(
      "click",
      async () => {

        if (
          !navigator.clipboard ||
          !navigator.clipboard.read
        ) {

          toast(
            "Clipboard image access is not available in this browser.",
            true
          );

          return;
        }


        try {

          const items =
            await navigator.clipboard.read();


          let found =
            false;


          for (
            const clipboardItem
            of items
          ) {

            const imageType =
              clipboardItem.types.find(
                type =>
                  type.startsWith(
                    "image/"
                  )
              );


            if (!imageType) {
              continue;
            }


            const blob =
              await clipboardItem.getType(
                imageType
              );


            const extension =
              imageType.includes("png")
                ? "png"
                : "jpg";


            const file =
              new File(
                [blob],
                `clipboard-${Date.now()}.${extension}`,
                {
                  type:
                    imageType
                }
              );


            imageQueue.addFiles(
              [file]
            );


            found =
              true;

            break;
          }


          if (!found) {

            toast(
              "No image was found in the clipboard.",
              true
            );
          }

        } catch (error) {

          console.error(error);

          toast(
            "Clipboard permission was denied or unavailable.",
            true
          );
        }
      }
    );


    document.addEventListener(
      "paste",
      event => {

        const clipboardItems =
          Array.from(
            event.clipboardData?.items ||
            []
          );


        const imageItem =
          clipboardItems.find(
            item =>
              item.type.startsWith(
                "image/"
              )
          );


        if (!imageItem) return;


        const blob =
          imageItem.getAsFile();


        if (!blob) return;


        const extension =
          blob.type.includes("png")
            ? "png"
            : "jpg";


        const file =
          new File(
            [blob],
            `pasted-image-${Date.now()}.${extension}`,
            {
              type:
                blob.type
            }
          );


        imageQueue.addFiles(
          [file]
        );


        toast(
          "Image pasted from clipboard."
        );
      }
    );
  }


  /* ==========================================================
     SORT IMAGES
     ========================================================== */

  function initImageSorting(
    imageQueue
  ) {

    const button =
      $("#sort-images");


    if (!button) return;


    button.addEventListener(
      "click",
      () => {

        if (
          !imageQueue.items.length
        ) {
          return;
        }


        imageQueue.sortByName();

        toast(
          "Images sorted by name."
        );
      }
    );


    const originalRender =
      imageQueue.render.bind(
        imageQueue
      );


    imageQueue.render =
      function () {

        originalRender();

        button.disabled =
          this.items.length === 0;
      };
  }


  /* ==========================================================
     PDF TOOLS
     ========================================================== */

  let pdfWorkspace = {
    mode: null,
    file: null
  };


  function initPDFTools() {

    const mergeButton =
      $("#choose-merge-pdfs");

    const mergeInput =
      $("#input-merge-pdfs");


    const splitButton =
      $("#choose-split-pdf");

    const splitInput =
      $("#input-split-pdf");


    const extractButton =
      $("#choose-extract-pdf");

    const extractInput =
      $("#input-extract-pdf");


    if (
      mergeButton &&
      mergeInput
    ) {

      mergeButton.addEventListener(
        "click",
        () =>
          mergeInput.click()
      );


      mergeInput.addEventListener(
        "change",
        async () => {

          const files =
            Array.from(
              mergeInput.files || []
            );


          mergeInput.value = "";


          if (
            files.length < 2
          ) {

            toast(
              "Select at least two PDF files to merge.",
              true
            );

            return;
          }


          await mergePDFs(
            files
          );
        }
      );
    }


    if (
      splitButton &&
      splitInput
    ) {

      splitButton.addEventListener(
        "click",
        () =>
          splitInput.click()
      );


      splitInput.addEventListener(
        "change",
        async () => {

          const file =
            splitInput.files?.[0];


          splitInput.value = "";


          if (!file) return;


          openPDFWorkspace(
            "split",
            file
          );
        }
      );
    }


    if (
      extractButton &&
      extractInput
    ) {

      extractButton.addEventListener(
        "click",
        () =>
          extractInput.click()
      );


      extractInput.addEventListener(
        "change",
        async () => {

          const file =
            extractInput.files?.[0];


          extractInput.value = "";


          if (!file) return;


          openPDFWorkspace(
            "extract",
            file
          );
        }
      );
    }


    const close =
      $("#close-pdf-workspace");


    if (close) {

      close.addEventListener(
        "click",
        closePDFWorkspace
      );
    }


    const process =
      $("#pdf-workspace-action");


    if (process) {

      process.addEventListener(
        "click",
        processPDFWorkspace
      );
    }


    const clear =
      $("#pdf-workspace-clear");


    if (clear) {

      clear.addEventListener(
        "click",
        closePDFWorkspace
      );
    }
  }


  /* ==========================================================
     MERGE PDFs
     ========================================================== */

  async function mergePDFs(
    files
  ) {

    if (!window.PDFLib) {

      toast(
        "PDF library could not load.",
        true
      );

      return;
    }


    try {

      showProgress(
        "Merging PDFs…",
        0
      );


      const {
        PDFDocument
      } = window.PDFLib;


      const output =
        await PDFDocument.create();


      for (
        let index = 0;
        index < files.length;
        index++
      ) {

        const file =
          files[index];


        updateProgress(
          `Reading PDF ${
            index + 1
          } of ${files.length}…`,
          (index / files.length) * 90
        );


        const bytes =
          await file.arrayBuffer();


        const source =
          await PDFDocument.load(
            bytes
          );


        const pages =
          await output.copyPages(
            source,
            source.getPageIndices()
          );


        pages.forEach(
          page =>
            output.addPage(page)
        );
      }


      const bytes =
        await output.save();


      downloadBytes(
        bytes,
        `merged-pdf-${dateStamp()}.pdf`
      );


      bumpTicket();


      updateProgress(
        "PDFs merged successfully.",
        100
      );


      toast(
        "PDFs merged successfully."
      );

    } catch (error) {

      console.error(error);

      toast(
        "Could not merge these PDFs.",
        true
      );

    } finally {

      setTimeout(
        hideProgress,
        800
      );
    }
  }


  /* ==========================================================
     PDF WORKSPACE
     ========================================================== */

  function openPDFWorkspace(
    mode,
    file
  ) {

    pdfWorkspace.mode =
      mode;

    pdfWorkspace.file =
      file;


    const workspace =
      $("#pdf-workspace");


    if (!workspace) return;


    workspace.hidden =
      false;


    const name =
      $("#workspace-file-name");


    const info =
      $("#workspace-file-info");


    const action =
      $("#pdf-workspace-action");


    const range =
      $("#pdf-page-range");


    const splitEvery =
      $("#pdf-split-every-page");


    if (name) {
      name.textContent =
        file.name;
    }


    if (info) {

      info.textContent =
        `${formatBytes(
          file.size
        )} • ${
          mode === "split"
            ? "Split PDF"
            : "Extract pages"
        }`;
    }


    if (range) {
      range.value = "";
    }


    if (splitEvery) {

      splitEvery.checked =
        false;

      splitEvery.parentElement.style.display =
        mode === "split"
          ? ""
          : "none";
    }


    if (action) {

      action.textContent =
        mode === "split"
          ? "Split PDF"
          : "Extract Pages";
    }


    workspace.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }


  function closePDFWorkspace() {

    pdfWorkspace.mode =
      null;

    pdfWorkspace.file =
      null;


    const workspace =
      $("#pdf-workspace");


    if (workspace) {
      workspace.hidden =
        true;
    }
  }


  async function processPDFWorkspace() {

    if (
      !pdfWorkspace.file ||
      !pdfWorkspace.mode
    ) {

      return;
    }


    if (!window.PDFLib) {

      toast(
        "PDF library could not load.",
        true
      );

      return;
    }


    try {

      showProgress(
        "Reading PDF…",
        10
      );


      const bytes =
        await pdfWorkspace.file.arrayBuffer();


      const {
        PDFDocument
      } = window.PDFLib;


      const source =
        await PDFDocument.load(
          bytes
        );


      const pageCount =
        source.getPageCount();


      if (
        pdfWorkspace.mode === "split"
      ) {

        await processSplitPDF(
          source,
          pageCount
        );

      } else {

        await processExtractPDF(
          source,
          pageCount
        );
      }

    } catch (error) {

      console.error(error);

      toast(
        "Could not process this PDF.",
        true
      );

    } finally {

      setTimeout(
        hideProgress,
        800
      );
    }
  }


  /* ==========================================================
     SPLIT PDF
     ========================================================== */

  async function processSplitPDF(
    source,
    pageCount
  ) {

    const {
      PDFDocument
    } = window.PDFLib;


    const splitEvery =
      $("#pdf-split-every-page")
        ?.checked;


    const rangeText =
      $("#pdf-page-range")
        ?.value
        .trim();


    if (
      !splitEvery &&
      !rangeText
    ) {

      toast(
        "Enter page numbers or choose split every page.",
        true
      );

      return;
    }


    if (splitEvery) {

      for (
        let i = 0;
        i < pageCount;
        i++
      ) {

        updateProgress(
          `Creating page ${
            i + 1
          } of ${pageCount}…`,
          (i / pageCount) * 90
        );


        const output =
          await PDFDocument.create();


        const [
          page
        ] =
          await output.copyPages(
            source,
            [i]
          );


        output.addPage(
          page
        );


        const bytes =
          await output.save();


        downloadBytes(
          bytes,
          `page-${i + 1}.pdf`
        );
      }


      bumpTicket();


      toast(
        `${pageCount} individual PDF files created.`
      );


      updateProgress(
        "Split complete.",
        100
      );


      return;
    }


    const pages =
      parsePageRange(
        rangeText,
        pageCount
      );


    if (!pages.length) {

      toast(
        "No valid pages were selected.",
        true
      );

      return;
    }


    const output =
      await PDFDocument.create();


    const copied =
      await output.copyPages(
        source,
        pages
      );


    copied.forEach(
      page =>
        output.addPage(page)
    );


    const outputBytes =
      await output.save();


    downloadBytes(
      outputBytes,
      `split-pages-${dateStamp()}.pdf`
    );


    bumpTicket();


    updateProgress(
      "Split complete.",
      100
    );


    toast(
      `${pages.length} pages exported.`
    );
  }


  /* ==========================================================
     EXTRACT PDF
     ========================================================== */

  async function processExtractPDF(
    source,
    pageCount
  ) {

    const rangeText =
      $("#pdf-page-range")
        ?.value
        .trim();


    if (!rangeText) {

      toast(
        "Enter the pages you want to extract.",
        true
      );

      return;
    }


    const pages =
      parsePageRange(
        rangeText,
        pageCount
      );


    if (!pages.length) {

      toast(
        "No valid pages were selected.",
        true
      );

      return;
    }


    const {
      PDFDocument
    } = window.PDFLib;


    const output =
      await PDFDocument.create();


    const copied =
      await output.copyPages(
        source,
        pages
      );


    copied.forEach(
      page =>
        output.addPage(page)
    );


    const bytes =
      await output.save();


    downloadBytes(
      bytes,
      `extracted-pages-${dateStamp()}.pdf`
    );


    bumpTicket();


    updateProgress(
      "Pages extracted.",
      100
    );


    toast(
      `${pages.length} page${
        pages.length === 1
          ? ""
          : "s"
      } extracted.`
    );
  }


  /* ==========================================================
     PAGE RANGE PARSER
     ========================================================== */

  function parsePageRange(
    value,
    pageCount
  ) {

    const result =
      new Set();


    const parts =
      String(value)
        .split(",");


    parts.forEach(
      part => {

        const token =
          part.trim();


        if (!token) return;


        if (
          /^\d+$/.test(
            token
          )
        ) {

          const page =
            Number(token);


          if (
            page >= 1 &&
            page <= pageCount
          ) {

            result.add(
              page - 1
            );
          }


          return;
        }


        const match =
          /^(\d+)\s*-\s*(\d+)$/
            .exec(token);


        if (!match) return;


        let start =
          Number(match[1]);

        let end =
          Number(match[2]);


        if (
          start > end
        ) {

          [
            start,
            end
          ] = [
            end,
            start
          ];
        }


        start =
          Math.max(
            1,
            start
          );

        end =
          Math.min(
            pageCount,
            end
          );


        for (
          let page = start;
          page <= end;
          page++
        ) {

          result.add(
            page - 1
          );
        }
      }
    );


    return Array.from(
      result
    ).sort(
      (a, b) => a - b
    );
  }


  /* ==========================================================
     CANCEL
     ========================================================== */

  function initCancel() {

    const button =
      $("#cancel-conversion");


    if (!button) return;


    button.addEventListener(
      "click",
      () => {

        state.cancelling =
          true;


        toast(
          "Conversion cancelled."
        );
      }
    );
  }


  /* ==========================================================
     BRAND HOME
     ========================================================== */

  function initBrandHome() {

    const brand =
      $("#brandHome");


    if (!brand) return;


    brand.addEventListener(
      "click",
      event => {

        event.preventDefault();


        const firstTab =
          $("#tab-images");


        if (firstTab) {
          firstTab.click();
        }


        window.scrollTo({
          top: 0,
          behavior: "smooth"
        });
      }
    );
  }


  /* ==========================================================
     DATE
     ========================================================== */

  function dateStamp() {

    const now =
      new Date();


    const year =
      now.getFullYear();


    const month =
      String(
        now.getMonth() + 1
      ).padStart(2, "0");


    const day =
      String(
        now.getDate()
      ).padStart(2, "0");


    return `${year}-${month}-${day}`;
  }


  /* ==========================================================
     INITIALIZE
     ========================================================== */

  function init() {

    initTabs();

    initTheme();

    initCancel();

    initBrandHome();


    const imageQueue =
      new FileQueue({
        name: "images",

        accept: [
          "jpg",
          "jpeg",
          "png",
          "webp",
          "gif",
          "bmp",
          "svg"
        ],

        dropzoneId:
          "dropzone-images",

        inputId:
          "input-images",

        listId:
          "list-images",

        convertBtnId:
          "convert-images",

        clearBtnId:
          "clear-images",

        countId:
          "images-count"
      });


    const wordQueue =
      new FileQueue({
        name: "word",

        accept: [
          "docx"
        ],

        dropzoneId:
          "dropzone-word",

        inputId:
          "input-word",

        listId:
          "list-word",

        convertBtnId:
          "convert-word",

        clearBtnId:
          "clear-word",

        countId:
          "word-count"
      });


    const documentQueue =
      new FileQueue({
        name: "documents",

        accept: [
          "txt",
          "md",
          "markdown",
          "html",
          "htm"
        ],

        dropzoneId:
          "dropzone-docs",

        inputId:
          "input-docs",

        listId:
          "list-docs",

        convertBtnId:
          "convert-docs",

        clearBtnId:
          "clear-docs",

        countId:
          "docs-count"
      });


    initClipboard(
      imageQueue
    );


    initImageSorting(
      imageQueue
    );


    initPDFTools();


    /* Make sure initial button states are correct. */
    imageQueue.render();
    wordQueue.render();
    documentQueue.render();


    console.log(
      "Press & Bind initialized successfully."
    );
  }


  /* ==========================================================
     START
     ========================================================== */

  if (
    document.readyState ===
    "loading"
  ) {

    document.addEventListener(
      "DOMContentLoaded",
      init
    );

  } else {

    init();
  }

})();