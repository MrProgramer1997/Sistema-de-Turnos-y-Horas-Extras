// Revalidate permissions before displaying a page restored from browser history.
window.addEventListener('pageshow',event=>{
 if(event.persisted&&!esPaginaLoginSidebar()){
  document.querySelectorAll('main,.main-content,dialog,.modal').forEach(el=>{el.hidden=true;});
  window.location.reload();
 }
});
let controlPermisos720=null;
document.addEventListener("DOMContentLoaded", async () => {
  if (esPaginaLoginSidebar()) return;
  const sidebarListo=cargarHtmlSidebarSeguro().then(html=>({html}),error=>({error}));
  try {
    controlPermisos720=await import("./permisos-modulos.js?v=763");
    const modulo=controlPermisos720.moduloDeRuta(location.pathname);
    const actual=await controlPermisos720.exigirModulo(modulo);
    if(!actual)return;
    window.addEventListener("ccp-permisos-actualizados",event=>{aplicarPermisosSidebar();controlPermisos720.filtrarEnlaces(event.detail);});
    let comprobando=false,ultimaComprobacion=Date.now();
    const validar=async()=>{if(comprobando||document.hidden||Date.now()-ultimaComprobacion<10000)return;comprobando=true;ultimaComprobacion=Date.now();try{const s=await controlPermisos720.exigirModulo(modulo);if(s)controlPermisos720.filtrarEnlaces(s);}finally{comprobando=false;}};
    window.addEventListener("focus",validar);
    document.addEventListener("visibilitychange",validar);
  }catch(e){console.error("No se pudieron verificar permisos",e);return;}


  let container = document.getElementById("sidebar-container");

  /*
    Regla defensiva:
    Algunos módulos administrativos pueden no traer el contenedor del sidebar
    o pueden quedar con una versión anterior del HTML. Si no existe, se crea
    sin tocar el resto de la página.
  */
  if (!container) {
    container = document.createElement("div");
    container.id = "sidebar-container";
    document.body.prepend(container);
  }

  try {
    const resultado = await sidebarListo;
    if(resultado.error)throw resultado.error;
    container.innerHTML = resultado.html;
    const version=document.createElement('small');version.id='ccpVersionNavegacion762';version.textContent='Navegacion 7.62';version.style.cssText='display:block;padding:12px;color:#b6c9df;font-size:10px';container.querySelector('nav,.sidebar-global')?.append(version);

    aplicarPermisosSidebar();
    controlPermisos720.filtrarEnlaces(obtenerSesionActualSidebar());
    activarLinkActivo();
    configurarLogout();
    configurarToggleMobile();
    configurarToggleSidebarEscritorio();

  } catch (error) {
    console.error("Error cargando sidebar:", error);
  }
});

function esPaginaLoginSidebar() {
  const page = String(window.location.pathname.split("/").pop() || "").toLowerCase();
  return page.includes("login");
}

async function cargarHtmlSidebarSeguro() {
  const rutas = [
    "../components/sidebar.html?v=che-1",
    "./components/sidebar.html?v=che-1",
    "/components/sidebar.html?v=che-1"
  ];

  let ultimoError = null;

  for (const ruta of rutas) {
    try {
      const response = await fetch(ruta);
      if (!response.ok) {
        ultimoError = new Error(`No se pudo cargar ${ruta}`);
        continue;
      }

      const html = await response.text();
      if (html && html.trim()) return html;
    } catch (error) {
      ultimoError = error;
    }
  }

  throw ultimoError || new Error("No se pudo cargar el sidebar.");
}

function obtenerSesionActualSidebar() {
  const llaves = [
    "ccp_sesion",
    "usuarioActual",
    "empleadoActual",
    "sessionUser",
    "userData",
    "authUser",
    "usuarioLogueado",
    "empleadoSesion"
  ];

  for (const llave of llaves) {
    const raw = localStorage.getItem(llave) || sessionStorage.getItem(llave);
    if (!raw) continue;

    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") return obj;
    } catch (error) {
      continue;
    }
  }

  return null;
}

function normalizarTextoSidebar(valor) {
  return String(valor || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "_");
}

function obtenerRolSidebar(sesion) {
  if (!sesion) return "empleado";

  const rolPrincipal = normalizarTextoSidebar(
    sesion.rol ||
    sesion.tipo_usuario ||
    sesion.perfil ||
    ""
  );

  if (!rolPrincipal) return "empleado";

  if (rolPrincipal === "empleado") return "empleado";
  if (rolPrincipal.includes("admin") || rolPrincipal.includes("administrador")) return "admin";
  if (rolPrincipal.includes("gerencia") || rolPrincipal.includes("gerente")) return "gerencia";
  if (rolPrincipal.includes("bienestar")) return "bienestar";
  if (rolPrincipal.includes("direccion_financiera") || rolPrincipal.includes("direccion_administrativa")) return "direccion_financiera";
  if (rolPrincipal.includes("servicios_generales")) return "servicios_generales";

  /*
    Importante:
    A&B solo cuenta como rol administrativo si viene explícitamente en sesion.rol.
    Nunca se infiere desde área, centro de costos o cargo.
  */
  if (
    rolPrincipal === "ayb" ||
    rolPrincipal === "ayb_admin" ||
    rolPrincipal.includes("alimentos_y_bebidas_admin")
  ) {
    return "ayb";
  }

  return rolPrincipal || "empleado";
}

function obtenerModulosPermitidosSidebar(sesion) {
  return Array.isArray(sesion?.modulos_permitidos)
    ? sesion.modulos_permitidos.map((m) => normalizarTextoSidebar(m))
    : [];
}

function usuarioEsAdminSidebar(sesion) {
  if (!sesion) return false;

  const cedula = String(sesion.cedula || sesion.usuario || sesion.username || "").trim();
  const nombre = normalizarTextoSidebar(
    sesion.nombre_completo ||
    `${sesion.nombres || ""} ${sesion.apellidos || ""}`
  );

  const rol = obtenerRolSidebar(sesion);

  return (
    sesion.puede_ver_todo === true ||
    String(sesion.puede_ver_todo).toLowerCase() === "true" ||
    rol === "admin" ||
    cedula === "1088029438" ||
    nombre.includes("jhonnier")
  );
}

function usuarioEsAdministrativoSidebar(sesion) {
  if (!sesion) return false;
  if (usuarioEsAdminSidebar(sesion)) return true;

  const rol = obtenerRolSidebar(sesion);
  const modulos = obtenerModulosPermitidosSidebar(sesion);

  const rolesAdministrativos = [
    "gerencia",
    "bienestar",
    "direccion_financiera",
    "ayb",
    "servicios_generales"
  ];

  return (
    rolesAdministrativos.includes(rol) ||
    modulos.includes("dashboard") ||
    modulos.includes("programacion-ayb") ||
    modulos.includes("solicitudes-bienestar") ||
    modulos.includes("empleados")
  );
}

function obtenerClaveModuloSidebar(href) {
  const valor = String(href || "").toLowerCase();

  /*
    Importante:
    dashboard.html y dashboard-ayb.html son módulos distintos.
    Si se valida primero "dashboard", dashboard-ayb queda mal clasificado.
  */
  if (valor.includes("dashboard-ayb")) return "dashboard-ayb";
  if (valor.includes("control-horas-extras")) return "control-horas-extras";
  if (valor.includes("horas-extras")) return "horas-extras";
  if (valor.includes("asistencia")) return "asistencia";
  if (valor.includes("dashboard")) return "dashboard";
  if (valor.includes("usuarios-admin")) return "usuarios-admin";
  if (valor.includes("cocina-chef")) return "cocina-chef";
  if (valor.includes("empleados")) return "empleados";
  if (valor.includes("solicitudes-bienestar")) return "solicitudes-bienestar";
  if (valor.includes("programacion-ayb")) return "programacion-ayb";
  if (valor.includes("programacion-administrativo")) return "programacion-administrativo";
  if (valor.includes("programacion-operaciones")) return "programacion-operaciones";
  if (valor.includes("programacion-mantenimiento")) return "programacion-mantenimiento";
  if (valor.includes("mis-turnos.html")) return "mis-turnos";
  if (valor.includes("mis-turnos-ayb")) return "mis-turnos-ayb";
  if (valor.includes("mis-turnos-administrativo")) return "mis-turnos-administrativo";
  if (valor.includes("login")) return "login";

  return valor;
}

function usuarioPuedeVerModuloSidebar(sesion,modulo){return modulo==="login"||!!controlPermisos720?.tieneModulo(sesion,modulo);}

function aplicarPermisosSidebar() {
  const sesion = obtenerSesionActualSidebar();
  const rol = obtenerRolSidebar(sesion);
  const container = document.getElementById("sidebar-container");

  if (!container) return;

  const links = container.querySelectorAll(".sidebar-nav .nav-link, .sidebar-global .nav-link, .nav-link");

  links.forEach((link) => {
    const href = link.getAttribute("href") || "";
    const modulo = obtenerClaveModuloSidebar(href);
    const rolesPermitidos = String(link.dataset.roles || "")
      .split(",")
      .map((item) => normalizarTextoSidebar(item))
      .filter(Boolean);

    if (rol === "empleado" && !["mis-turnos", "mis-turnos-ayb", "mis-turnos-administrativo", "login"].includes(modulo)) {
      ocultarLinkSidebar(link);
      return;
    }

    if (usuarioPuedeVerModuloSidebar(sesion, modulo, rolesPermitidos)) {
      mostrarLinkSidebar(link);
    } else {
      ocultarLinkSidebar(link);
    }
  });
}

function mostrarLinkSidebar(link) {
  link.classList.remove("d-none");
  link.style.display = "";
  link.removeAttribute("aria-hidden");
}

function ocultarLinkSidebar(link) {
  link.classList.add("d-none");
  link.style.display = "none";
  link.setAttribute("aria-hidden", "true");
}

function activarLinkActivo() {
  const links = document.querySelectorAll("#sidebar-container .nav-link");
  const currentPage = window.location.pathname.split("/").pop();

  links.forEach((link) => {
    const href = link.getAttribute("href");
    if (href === currentPage || String(href || "").endsWith(`/${currentPage}`)) {
      link.classList.add("active");
    }
  });
}

function configurarLogout() {
  const btn = document.getElementById("btnLogout");
  if (!btn) return;
  btn.addEventListener("click", async (e) => {
    e.preventDefault();e.stopImmediatePropagation();
    if(btn.dataset.cerrando==='1')return;
    btn.dataset.cerrando='1';btn.setAttribute('aria-disabled','true');
    const label=btn.textContent;btn.textContent='Cerrando sesion...';
    document.querySelectorAll('main,.main-content,dialog,.modal').forEach(el=>el.hidden=true);
    try {
      const script=Array.from(document.scripts).find(s=>/\/js\/layout\.js(?:\?|$)/.test(s.src));
      const base=script?.src||new URL('../js/layout.js',window.location.href).href;
      const modulo=await import(new URL('./sesion-protegida.js?v=750',base).href);
      const resultado=await modulo.cerrarSesionSegura();
      window.location.replace('login.html?empleado=1&salida='+(resultado.servidorConfirmado?'ok':'local'));
    }catch(error){
      btn.dataset.cerrando='0';btn.removeAttribute('aria-disabled');btn.textContent=label;
      alert(error.message||'No se pudo cerrar la sesion. Reintenta antes de cambiar de cuenta.');
    }
  },true);
}

function configurarToggleSidebarEscritorio() {
  const sidebar = document.querySelector(".sidebar-global");
  if (!sidebar) return;

  let btn = document.getElementById("btnToggleSidebarDesktop");
  if (!btn) {
    btn = document.createElement("button");
    btn.id = "btnToggleSidebarDesktop";
    btn.type = "button";
    btn.className = "btn-toggle-sidebar-desktop";
    btn.setAttribute("aria-label", "Ocultar o mostrar menú de navegación");
    btn.title = "Ocultar / mostrar menú";
    btn.innerHTML = "☰";
    document.body.appendChild(btn);
  }

  const estadoGuardado = localStorage.getItem("ccp_sidebar_colapsado") === "1";
  document.body.classList.toggle("sidebar-collapsed", estadoGuardado);
  btn.setAttribute("aria-pressed", estadoGuardado ? "true" : "false");

  btn.addEventListener("click", () => {
    const colapsado = !document.body.classList.contains("sidebar-collapsed");
    document.body.classList.toggle("sidebar-collapsed", colapsado);
    localStorage.setItem("ccp_sidebar_colapsado", colapsado ? "1" : "0");
    btn.setAttribute("aria-pressed", colapsado ? "true" : "false");
  });
}

function configurarToggleMobile() {
  const btn = document.querySelector(".btn-toggle-sidebar");
  const sidebar = document.querySelector(".sidebar-global");

  if (!btn || !sidebar) return;

  btn.addEventListener("click", () => {
    sidebar.classList.toggle("open");
    aplicarPermisosSidebar();
  });

  document.querySelectorAll(".sidebar-global .nav-link").forEach((link) => {
    link.addEventListener("click", () => {
      sidebar.classList.remove("open");
    });
  });
}
