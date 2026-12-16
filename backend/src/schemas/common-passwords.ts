// Common and locale-relevant passwords of 12+ code points, in lower case.
// The list is static and ships with the build; a value is refused when it
// matches an entry exactly after `toLowerCase()`.
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  '123456789012', '1234567890123', '12345678901234', '111111111111', '000000000000', '999999999999',
  '123123123123', '112233445566', '123451234512',
  'qwertyuiop12', 'qwertyuiopasd', 'qwertyuiopasdf', '1q2w3e4r5t6y', '1qaz2wsx3edc', 'zaq12wsxzaq1',
  'asdfghjkl123', 'qazwsxedcrfv', 'qwerty123456',
  'password1234', 'password12345', 'password123!', 'password12345!', 'password123456', 'passwordpassword',
  'passw0rd1234', 'p@ssw0rd1234', 'p@ssword1234', 'iloveyou1234', 'iloveyou12345', 'letmein12345',
  'welcome12345', 'welcome123456', 'abc123456789', 'abcdefghijkl', 'changeme1234',
  'admin1234567', 'administrador', 'administrator', 'superadmin123', 'superadmin1234', 'root123456789',
  'user123456789', 'test123456789',
  'contraseña123', 'contraseña1234', 'contrasena123', 'contrasena1234', 'micontraseña1', 'micontrasena12',
  'teamo1234567', 'teamo12345678', 'bienvenido123', 'bienvenido1234', 'bienvenidos123',
  'colegio12345', 'colegio123456', 'escuela12345', 'escuela123456', 'ecuador12345', 'ecuador123456',
  'quito12345678', 'guayaquil1234', 'estudiante123', 'profesor12345', 'maestro123456', 'familia123456',
  'amigos1234567', 'futbol1234567', 'deporte123456', 'verano1234567', 'invierno12345',
  'noviembre2026', 'diciembre2026', 'enero12345678', 'cumpleanos123', 'felicidades12', 'navidad123456',
  'vacaciones1234', 'trabajo123456', 'oficina12345', 'empresa123456', 'sistema123456', 'seguridad1234',
  'acceso1234567', 'clave12345678', 'clavesecreta12', 'secreto123456', 'confianza1234', 'esperanza1234',
  'alegría123456', 'corazon123456', 'estrella12345', 'mariposa12345', 'princesa12345', 'dragon1234567',
  'monkey1234567', 'mascota123456', 'perrito123456', 'gatito1234567', 'chocolate1234', 'cafe123456789',
  'cerveza123456', 'musica1234567', 'pelicula1234', 'videojuegos12', 'celular12345', 'internet1234',
  'facebook12345', 'instagram1234', 'whatsapp12345', 'tiktok1234567', 'youtube123456', 'netflix123456',
  'spotify123456', 'mercadolibre1', 'banco12345678', 'tarjeta123456', 'dinero1234567', 'ahorros123456',
  'salud12345678', 'medico1234567', 'hospital12345', 'covid12345678', 'vacuna1234567', 'estudio123456',
  'universidad12', 'bachiller1234', 'licenciatura1', 'matricula1234', 'asistencia123', 'reporte1234567',
]);
