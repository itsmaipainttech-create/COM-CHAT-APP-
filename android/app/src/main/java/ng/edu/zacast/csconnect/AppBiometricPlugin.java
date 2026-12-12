package ng.edu.zacast.csconnect;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AppBiometric")
public class AppBiometricPlugin extends Plugin {

    private static final int AUTHENTICATORS =
        BiometricManager.Authenticators.BIOMETRIC_STRONG |
        BiometricManager.Authenticators.BIOMETRIC_WEAK;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        BiometricManager biometricManager = BiometricManager.from(getContext());
        int status = biometricManager.canAuthenticate(AUTHENTICATORS);
        ret.put("available", status == BiometricManager.BIOMETRIC_SUCCESS);
        if (status != BiometricManager.BIOMETRIC_SUCCESS) {
            ret.put("code", status);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        FragmentActivity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("error", "Activity unavailable");
            call.resolve(ret);
            return;
        }

        BiometricManager biometricManager = BiometricManager.from(getContext());
        if (biometricManager.canAuthenticate(AUTHENTICATORS) != BiometricManager.BIOMETRIC_SUCCESS) {
            JSObject ret = new JSObject();
            ret.put("success", false);
            ret.put("error", "Fingerprint authentication is not configured on this device.");
            call.resolve(ret);
            return;
        }

        String title = call.getString("title", "ZACAST CS CONNECT");
        String subtitle = call.getString("subtitle", "Verify your fingerprint to continue");
        String negativeButton = call.getString("negativeButtonText", "Use PIN");

        AtomicBoolean resolved = new AtomicBoolean(false);

        activity.runOnUiThread(() -> {
            Executor executor = ContextCompat.getMainExecutor(getContext());
            BiometricPrompt prompt = new BiometricPrompt(
                activity,
                executor,
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        super.onAuthenticationSucceeded(result);
                        if (resolved.compareAndSet(false, true)) {
                            JSObject ret = new JSObject();
                            ret.put("success", true);
                            call.resolve(ret);
                        }
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        super.onAuthenticationError(errorCode, errString);
                        if (resolved.compareAndSet(false, true)) {
                            JSObject ret = new JSObject();
                            ret.put("success", false);
                            if (errorCode != BiometricPrompt.ERROR_NEGATIVE_BUTTON &&
                                errorCode != BiometricPrompt.ERROR_USER_CANCELED) {
                                ret.put("error", errString.toString());
                            }
                            call.resolve(ret);
                        }
                    }
                }
            );

            BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
                .setNegativeButtonText(negativeButton)
                .setAllowedAuthenticators(AUTHENTICATORS)
                .build();

            prompt.authenticate(promptInfo);
        });
    }
}
