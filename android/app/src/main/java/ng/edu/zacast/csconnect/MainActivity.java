package ng.edu.zacast.csconnect;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppBiometricPlugin.class);
        super.onCreate(savedInstanceState);
        createNotificationChannels();
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel messagesChannel = new NotificationChannel(
                "zacast_messages",
                "ZACAST CS CONNECT Messages",
                NotificationManager.IMPORTANCE_HIGH
            );
            messagesChannel.setDescription("Notifications for private chats, group messages, documents, and calls");
            messagesChannel.enableVibration(true);

            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(messagesChannel);
            }
        }
    }
}
