// Where the program starts. The app can run a second copy of itself that is nothing but the output
// window (app/outputproc.js, started by app/outputhost.js); every other start is the app proper.
if (process.env.REVUZZJS_OUTPUT) await import('./outputproc.js');
else await import('./main.js');
