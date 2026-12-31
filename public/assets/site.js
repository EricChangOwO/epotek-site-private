(function(){
  var turnstileLoader;

  function loadTurnstile(){
    if(window.turnstile) return Promise.resolve(window.turnstile);
    if(turnstileLoader) return turnstileLoader;

    turnstileLoader = new Promise(function(resolve, reject){
      var script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.onload = function(){
        if(window.turnstile) resolve(window.turnstile);
        else reject(new Error('Turnstile did not initialize.'));
      };
      script.onerror = function(){ reject(new Error('Unable to load Turnstile.')); };
      document.head.appendChild(script);
    });

    return turnstileLoader;
  }

  function setupNavigation(nav, navIndex){
    var menu = nav.querySelector('.mobile-menu');
    var drawer = nav.querySelector('.nav-drawer') || nav.querySelector('.nav-links');
    if(!menu || !drawer) return;

    var navId = drawer.id || ('primary-nav-' + navIndex);
    drawer.id = navId;
    if(!drawer.hasAttribute('aria-label')){
      drawer.setAttribute('aria-label', 'Primary navigation');
    }
    menu.setAttribute('aria-controls', navId);
    menu.setAttribute('aria-expanded', 'false');

    // At desktop widths the drawer is shown as a permanent menu bar.
    var desktopQuery = window.matchMedia('(min-width: 901px)');

    function setDrawerHidden(hidden){
      var isHidden = hidden && !desktopQuery.matches;
      if(isHidden) drawer.setAttribute('aria-hidden', 'true');
      else drawer.removeAttribute('aria-hidden');
      if('inert' in drawer) drawer.inert = isHidden;
    }

    setDrawerHidden(true);

    function updateMenuLabel(expanded){
      var isEnglish = document.documentElement.lang === 'en';
      menu.setAttribute(
        'aria-label',
        expanded ? (isEnglish ? 'Close menu' : '關閉選單') : (isEnglish ? 'Open menu' : '開啟選單')
      );
    }

    function closeMenu(returnFocus){
      drawer.classList.remove('is-open');
      menu.setAttribute('aria-expanded', 'false');
      setDrawerHidden(true);
      updateMenuLabel(false);
      if(returnFocus) menu.focus();
    }

    function openMenu(){
      drawer.classList.add('is-open');
      menu.setAttribute('aria-expanded', 'true');
      setDrawerHidden(false);
      updateMenuLabel(true);
    }

    function onBreakpointChange(){
      closeMenu(false);
    }
    if(desktopQuery.addEventListener) desktopQuery.addEventListener('change', onBreakpointChange);
    else desktopQuery.addListener(onBreakpointChange);

    menu.addEventListener('click', function(){
      if(menu.getAttribute('aria-expanded') === 'true') closeMenu(false);
      else openMenu();
    });

    drawer.addEventListener('click', function(event){
      if(event.target.closest('a')) closeMenu(false);
    });

    document.addEventListener('click', function(event){
      if(menu.getAttribute('aria-expanded') === 'true' && !nav.contains(event.target)){
        closeMenu(false);
      }
    });

    document.addEventListener('keydown', function(event){
      if(event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true'){
        closeMenu(true);
      }
    });

    nav.querySelectorAll('.lang-btn').forEach(function(button){
      button.addEventListener('click', function(){
        updateMenuLabel(menu.getAttribute('aria-expanded') === 'true');
      });
    });

    updateMenuLabel(false);
  }

  function setupContactForm(form){
    var name = form.querySelector('[name="name"]');
    var company = form.querySelector('[name="company"]');
    var email = form.querySelector('[name="email"]');
    var message = form.querySelector('[name="message"]');
    var boardType = form.querySelector('[name="boardType"]');
    var layers = form.querySelector('[name="layers"]');
    var quantity = form.querySelector('[name="quantity"]');
    var finish = form.querySelector('[name="finish"]');
    var fileInput = form.querySelector('[name="attachments"]');
    var fileField = form.querySelector('.file-field');
    var fileList = form.querySelector('.file-list');
    var submit = form.querySelector('[type="submit"]');
    if(!name || !company || !email || !message || !submit) return;

    name.autocomplete = 'name';
    name.required = true;
    company.autocomplete = 'organization';
    email.autocomplete = 'email';
    email.required = true;
    message.required = true;
    message.minLength = 10;

    var honeypot = document.createElement('label');
    honeypot.className = 'hp-field';
    honeypot.setAttribute('aria-hidden', 'true');
    honeypot.innerHTML = 'Website<input name="website" type="text" tabindex="-1" autocomplete="off">';
    form.insertBefore(honeypot, submit);

    var status = document.createElement('p');
    status.className = 'form-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    form.appendChild(status);

    var turnstileContainer = document.createElement('div');
    turnstileContainer.className = 'turnstile-container cf-turnstile';
    turnstileContainer.setAttribute('data-action', 'turnstile-spin-v2');
    form.insertBefore(turnstileContainer, submit);

    var turnstileNotice = document.createElement('p');
    turnstileNotice.className = 'turnstile-notice';
    form.insertBefore(turnstileNotice, submit);

    var turnstileToken = '';
    var turnstileWidgetId = null;
    var verificationState = 'loading';
    submit.disabled = true;

    function updateVerificationNotice(state){
      verificationState = state;
      var isEnglish = document.documentElement.lang === 'en';
      var messages = {
        loading: isEnglish ? 'Loading verification…' : '載入人機驗證中…',
        ready: isEnglish ? 'Complete the verification before submitting.' : '請先完成人機驗證。',
        verified: isEnglish ? 'Verification complete.' : '人機驗證已完成。',
        expired: isEnglish ? 'Verification expired. Please try again.' : '驗證已過期，請重新完成。',
        error: isEnglish ? 'Verification is unavailable. Please try again later.' : '人機驗證暫時無法使用，請稍後再試。'
      };
      turnstileNotice.textContent = messages[state] || '';
      turnstileNotice.className = 'turnstile-notice' + (state === 'error' || state === 'expired' ? ' is-error' : '');
    }

    async function initializeTurnstile(){
      updateVerificationNotice('loading');
      try{
        var configResponse = await fetch('/api/contact', {
          method:'GET',
          headers:{'Accept':'application/json'},
          cache:'no-store'
        });
        var config = await configResponse.json().catch(function(){ return {}; });
        if(!configResponse.ok || !config.siteKey) throw new Error('Turnstile is not configured.');
        turnstileContainer.setAttribute('data-sitekey', config.siteKey);

        var turnstile = await loadTurnstile();
        turnstileWidgetId = turnstile.render(turnstileContainer, {
          sitekey:config.siteKey,
          theme:'dark',
          size:'flexible',
          action:'turnstile-spin-v2',
          'response-field':false,
          callback:function(token){
            turnstileToken = token;
            submit.disabled = false;
            updateVerificationNotice('verified');
          },
          'expired-callback':function(){
            turnstileToken = '';
            submit.disabled = true;
            updateVerificationNotice('expired');
          },
          'error-callback':function(){
            turnstileToken = '';
            submit.disabled = true;
            updateVerificationNotice('error');
          }
        });
        updateVerificationNotice('ready');
      }catch(error){
        submit.disabled = true;
        updateVerificationNotice('error');
      }
    }

    var MAX_FILES = 3;
    var MAX_FILE_BYTES = 4 * 1024 * 1024;
    var ALLOWED_EXTENSIONS = ['zip','rar','7z','tgz','pdf','gbr','ger','gtl','gbl','gts','gbs','gto','gbo','gtp','gbp','gko','gml','gm1','drl','xln','nc'];
    var selectedFiles = [];
    var fileError = '';

    function formatBytes(bytes){
      return bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
    }

    function validateFiles(files){
      var isEnglish = document.documentElement.lang === 'en';
      if(files.length > MAX_FILES){
        return isEnglish ? 'You can attach up to 3 files.' : '最多可附加 3 個檔案。';
      }
      var total = 0;
      for(var i = 0; i < files.length; i++){
        var ext = files[i].name.indexOf('.') >= 0 ? files[i].name.split('.').pop().toLowerCase() : '';
        if(ALLOWED_EXTENSIONS.indexOf(ext) < 0){
          return isEnglish
            ? 'Unsupported file type: ' + files[i].name + '. Please upload Gerber files (preferably zipped) or a PDF.'
            : '不支援的檔案格式：' + files[i].name + '。請上傳 Gerber（建議壓縮為 .zip）或 PDF。';
        }
        total += files[i].size;
      }
      if(total > MAX_FILE_BYTES){
        return isEnglish
          ? 'Attachments must total 4MB or less. Please email larger files to sales@epotek.com.tw.'
          : '附件合計不可超過 4MB，較大的檔案請直接寄至 sales@epotek.com.tw。';
      }
      return '';
    }

    function renderFiles(){
      if(!fileList) return;
      var isEnglish = document.documentElement.lang === 'en';
      fileList.innerHTML = '';
      selectedFiles.forEach(function(file, index){
        var item = document.createElement('li');
        var label = document.createElement('span');
        label.textContent = file.name + ' · ' + formatBytes(file.size);
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'file-remove';
        remove.setAttribute('aria-label', (isEnglish ? 'Remove ' : '移除 ') + file.name);
        remove.textContent = '×';
        remove.addEventListener('click', function(){
          selectedFiles.splice(index, 1);
          fileError = validateFiles(selectedFiles);
          renderFiles();
        });
        item.appendChild(label);
        item.appendChild(remove);
        fileList.appendChild(item);
      });
      if(fileError){
        var error = document.createElement('li');
        error.className = 'file-error';
        error.textContent = fileError;
        fileList.appendChild(error);
      }
    }

    function addFiles(files){
      var merged = selectedFiles.slice();
      Array.prototype.forEach.call(files, function(file){
        var duplicate = merged.some(function(existing){ return existing.name === file.name && existing.size === file.size; });
        if(!duplicate) merged.push(file);
      });
      fileError = validateFiles(merged);
      if(!fileError) selectedFiles = merged;
      renderFiles();
    }

    if(fileInput){
      fileInput.addEventListener('change', function(){
        addFiles(fileInput.files);
        fileInput.value = '';
      });
    }

    if(fileField){
      ['dragenter','dragover'].forEach(function(type){
        fileField.addEventListener(type, function(event){
          event.preventDefault();
          fileField.classList.add('is-dragover');
        });
      });
      ['dragleave','drop'].forEach(function(type){
        fileField.addEventListener(type, function(event){
          event.preventDefault();
          fileField.classList.remove('is-dragover');
        });
      });
      fileField.addEventListener('drop', function(event){
        if(event.dataTransfer && event.dataTransfer.files.length) addFiles(event.dataTransfer.files);
      });
    }

    document.querySelectorAll('.lang-btn').forEach(function(button){
      button.addEventListener('click', function(){
        updateVerificationNotice(verificationState);
        if(fileError) fileError = validateFiles(selectedFiles);
        renderFiles();
      });
    });

    form.removeAttribute('onsubmit');
    form.addEventListener('submit', async function(event){
      event.preventDefault();
      if(!form.reportValidity()) return;
      fileError = validateFiles(selectedFiles);
      if(fileError){
        renderFiles();
        return;
      }
      if(!turnstileToken){
        updateVerificationNotice('ready');
        return;
      }

      var isEnglish = document.documentElement.lang === 'en';
      var originalLabel = submit.innerHTML;
      submit.disabled = true;
      submit.setAttribute('aria-busy', 'true');
      submit.textContent = isEnglish ? 'Sending…' : '傳送中…';
      status.className = 'form-status';
      status.textContent = '';

      try{
        var body = new FormData();
        body.append('name', name.value);
        body.append('company', company.value);
        body.append('email', email.value);
        body.append('message', message.value);
        body.append('boardType', boardType ? boardType.value : '');
        body.append('layers', layers ? layers.value : '');
        body.append('quantity', quantity ? quantity.value : '');
        body.append('finish', finish ? finish.value : '');
        body.append('website', form.querySelector('[name="website"]').value);
        body.append('turnstileToken', turnstileToken);
        body.append('language', isEnglish ? 'en' : 'zh-Hant');
        body.append('source', window.location.href);
        selectedFiles.forEach(function(file){ body.append('attachments', file, file.name); });

        var response = await fetch('/api/contact', { method:'POST', body:body });
        var result = await response.json().catch(function(){ return {}; });
        if(!response.ok) throw new Error(result.error || (isEnglish ? 'Unable to send your inquiry.' : '目前無法送出詢價。'));

        form.reset();
        selectedFiles = [];
        fileError = '';
        renderFiles();
        status.className = 'form-status is-success';
        status.textContent = isEnglish ? 'Thank you. Your inquiry has been sent.' : '謝謝，您的詢價已成功送出。';
      }catch(error){
        status.className = 'form-status is-error';
        status.textContent = error && error.message ? error.message : (isEnglish ? 'Please try again later.' : '請稍後再試。');
      }finally{
        turnstileToken = '';
        if(turnstileWidgetId !== null && window.turnstile){
          window.turnstile.reset(turnstileWidgetId);
          updateVerificationNotice('ready');
        }
        submit.disabled = true;
        submit.removeAttribute('aria-busy');
        submit.innerHTML = originalLabel;
      }
    });

    initializeTurnstile();
  }

  function fitProductsHash(){
    if(location.hash !== '#products') return;
    var section = document.getElementById('products');
    var nav = document.querySelector('.nav');
    var head = section && section.querySelector('.block-head');
    var grid = section && section.querySelector('.product-grid');
    if(!section || !nav || !head || !grid) return;

    var navH = nav.getBoundingClientRect().height;
    var top = head.getBoundingClientRect().top + window.scrollY;
    var bottom = grid.getBoundingClientRect().bottom + window.scrollY;
    var blockH = bottom - top;
    var room = window.innerHeight - navH;
    var target;

    if(blockH <= room){
      target = top - navH - (room - blockH) / 2;
    } else {
      target = section.getBoundingClientRect().top + window.scrollY - navH - 12;
    }

    window.scrollTo(0, Math.max(0, target));
  }

  function scheduleProductsHash(){
    requestAnimationFrame(function(){
      requestAnimationFrame(fitProductsHash);
    });
  }

  if(document.readyState === 'complete') scheduleProductsHash();
  else window.addEventListener('load', scheduleProductsHash);
  window.addEventListener('hashchange', scheduleProductsHash);
  window.addEventListener('resize', scheduleProductsHash);
  document.querySelectorAll('.lang-btn').forEach(function(button){
    button.addEventListener('click', scheduleProductsHash);
  });

  document.querySelectorAll('.nav').forEach(setupNavigation);
  document.querySelectorAll('.form-mock').forEach(setupContactForm);
})();
