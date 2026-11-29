import { Server as SocketIOServer, Socket } from 'socket.io';
import { Server as HttpServer } from 'http';
import express, { Application } from 'express';
import httpStatus from 'http-status';
import AppError from './app/error/AppError';
import { verifyToken } from './app/utils/tokenManage';
import config from './app/config';
import { User } from './app/modules/user/user.model';
import mongoose, { Types } from 'mongoose';
import Notification from './app/modules/notifications/notifications.model';
import colors from 'colors';
import { callbackFn } from './app/utils/callbackFn';
import { profileDeclinedEmail, sendBookingNotificationEmail, sendRefundRequiredEmail, sendCancelRequestEmail, sendCancelRequestDeclinedEmail, sendDeliveryAcceptedEmail, sendReviewRequestEmail, sendNewMessageEmail, sendPaymentSuccessEmail, sendOrderAcceptedEmail, sendBookingRequestEmail, sendCommentOrReplyEmail, sendDeliveryRequestEmail, sendExtensionRequestEmail, sendExtensionAcceptedEmail, sendExtensionRejectedEmail, sendOrderDeclinedEmail, sendOrderCancelledEmail, sendGearMarketplaceApprovedEmail, sendGearMarketplaceDeclinedEmail, sendGearOrderPayoutCompletedEmail, sendWorkshopPayoutCompletedEmail, sendEventOrderPayoutCompletedEmail, sendEventOrderRefundCompletedEmail, sendOrderAutoCancelledEmail, sendOrderAutoDeliveredEmail, sendAutoDeliveryReminderEmail, sendGearDeliveryRequestEmail, sendGearDeliveryAcceptedEmail, sendGearDeliveryDeclinedEmail, sendGearOrderCancelledEmail, sendGearOrderSoldEmail, sendWorkshopDeclinedEmail, sendWorkshopApprovedEmail, sendWorkshopNewParticipantEmail, sendPackageApprovedEmail, sendPackageDeclinedEmail, accountDeleteRequestAdminEmail, frafolChoiceCancelledByAdminEmail, getServiceTypeLabel } from './app/utils/eamilNotifiacation';
import Chat from './app/modules/chat/chat.model';
import moment from 'moment-timezone';
import Message from './app/modules/message/message.model';
import { ChatService } from './app/modules/chat/chat.service';
import { text } from 'stream/consumers';
import { USER_ROLE } from './app/modules/user/user.constants';

// Define the socket server port
const socketPort: number = parseInt(process.env.SOCKET_PORT || '9020', 10);

const app: Application = express();

declare module 'socket.io' {
  interface Socket {
    user?: {
      _id: string;
      name: string;
      email: string;
      role: string;
    };
  }
}

// Initialize the Socket.IO server
let io: SocketIOServer;

export const connectedUsers = new Map<
  string,
  {
    socketID: string;
  }
>();

export const initSocketIO = async (server: HttpServer): Promise<void> => {
  const { Server } = await import('socket.io');

  io = new Server(server, {
    cors: {
      origin: '*', // Replace with your client's origin
      methods: ['GET', 'POST'],
      allowedHeaders: ['my-custom-header'], // Add any custom headers if needed
      credentials: true,
    },
  });

  // Start the HTTP server on the specified port
  server.listen(socketPort, () => {
    console.log(
      //@ts-ignore
      `---> Socket server is listening on : http://${config.ip}:${config.socket_port}`
        .yellow.bold,
    );
  });

  // Authentication middleware: now takes the token from headers.
  io.use(async (socket: Socket, next: (err?: any) => void) => {
    // Extract token from headers (ensure your client sends it in headers)
    const token =
      (socket.handshake.auth.token as string) ||
      (socket.handshake.headers.token as string) ||
      (socket.handshake.headers.authorization as string);

    if (!token) {
      return next(
        new AppError(
          httpStatus.UNAUTHORIZED,
          'Authentication error: Token missing',
        ),
      );
    }

    // const userDetails = verifyToken({token, access_secret: config.jwt_access_secret as string});

    let userDetails;
    try {
      userDetails = verifyToken({
        token,
        access_secret: config.jwt_access_secret as string,
      });
    } catch (err) {
      console.error('Socket JWT verify error:', err);
      return next(new Error('Authentication error: Invalid token'));
    }

    if (!userDetails) {
      return next(new Error('Authentication error: Invalid token'));
    }

    const user = await User.findById(userDetails.userId);
    if (!user) {
      return next(new Error('Authentication error: Používateľ sa nenašiel'));
    }

    socket.user = {
      _id: user._id.toString(), // Convert _id to string if necessary
      name: user.name as string,
      email: user.email,
      role: user.role,
    };
    next();
  });

  io.on('connection', async (socket: Socket) => {
    // =================== try catch 1 start ================
    try {
      // Automatically register the connected user to avoid missing the "userConnected" event.
      if (socket.user && socket.user._id) {
        connectedUsers.set(socket.user._id.toString(), { socketID: socket.id });

        const unreadNotificationCount = await Notification.countDocuments({
          receiverId: socket.user._id,
          isRead: false,
        });

        emitMessage(socket.user._id.toString());

        socket.emit(`notification`, {
              statusCode: 200,
              success: true,
              unreadCount: unreadNotificationCount >= 0 ? unreadNotificationCount : 0,
              timestamp: new Date()
            });


      }



      // (Optional) In addition to auto-registering, you can still listen for a "userConnected" event if needed.
      socket.on('userConnected', ({ userId }: { userId: string }) => {
        connectedUsers.set(userId, { socketID: socket.id });
      });

      //----------------------online array send for front end------------------------//
      io.emit('onlineUser', Array.from(connectedUsers.keys()));

      // ===================== join by user id ================================
      // socket.join(user?._id?.toString());

        socket.on("readNotification", () => {

          if(!socket.user || !socket.user._id) return;

          const objectId = new Types.ObjectId(socket.user._id);

          // 1ï¸âƒ£ Fire-and-forget: mark as read asynchronously
          Notification.updateMany(
            { receiverId: objectId, isRead: false },
            { $set: { isRead: true } }
          ).catch(err => {
            console.error("Error updating notifications:", err);
          });

          // 2ï¸âƒ£ Immediately emit unread count (0)
          socket.emit(`notification`, {
              statusCode: 200,
              success: true,
              unreadCount: 0,
              timestamp: new Date()
            });
        });
      
      // ======= message send ====
      socket.on(
        'send-message',
        async (
          payload: { text: string; images: string[]; chatId: string },
          callback,
        ) => {
          try {
            const { chatId, text, images } = payload;
            if (!chatId) {
              return callbackFn(callback, {
                success: false,
                message: 'chatId is required',
              });
            }

            // âœ… Validate chat exists
            const chat = await Chat.findById(chatId).select('users');
            if (!chat) {
              return callbackFn(callback, {
                success: false,
                message: 'Chat not found',
              });
            }

            // âœ… Filter other users in chat
            const receivers = chat.users.filter(
              (u) => u.toString() !== socket.user?._id,
            );

            // âœ… Find online users
            const receiverSocketIds = receivers
              .map((u) => connectedUsers.get(u.toString())?.socketID)
              .filter((id): id is string => Boolean(id));

            // âœ… Format time in timezone
            const time = moment()
              .tz('Asia/Dhaka')
              .format('YYYY-MM-DDTHH:mm:ss.SSS');

            // âœ… Create message first (important!)
            const newMessage = await Message.create({
              sender: socket.user?._id,
              receiver: receivers[0],
              chat: chatId,
              text,
              images,
              time,
            });

            // âœ… Outgoing payload
            const messagePayload = {
              success: true,
              chatId,
              sender: {
                _id: socket.user?._id,
                name: socket.user?.name,
                email: socket.user?.email,
                role: socket.user?.role,
              },
              text,
              images,
              time,
              messageId: newMessage._id,
              approvalStatus: newMessage.approvalStatus
            };

            // âœ… Emit to sender (local message)
            socket.emit(`message_received::${chatId}`, messagePayload);
            socket.emit('newMessage', messagePayload);
            // âœ… Emit only if receivers exist
            if (receiverSocketIds.length > 0) {

              io.to(receiverSocketIds).emit('newMessage', messagePayload);
              io.to(receiverSocketIds).emit(
                `message_received::${chatId}`,
                messagePayload,
              );
            }

            if(newMessage.approvalStatus === 'approved') {
                           // // ðŸ”” FIRE-AND-FORGET NOTIFICATIONS (NO WAIT)
                for (const receiverId of receivers) {
                  sendNotificationForNewMessage({
                    senderId: new mongoose.Types.ObjectId(socket.user?._id),
                    receiverId: new mongoose.Types.ObjectId(receiverId.toString()),
                    messageText: text || 'Poslal/a fotku.',
                  }).catch((err) => {
                    console.error('Notification failed:', err);
                  });
                }

              emitMessage(receivers[0].toString());
            }



            // âœ… Reply callback

            callbackFn(callback, { success: true, message: messagePayload });
          } catch (err: any) {
            console.error('Socket send-message error:', err);
            callbackFn(callback, {
              success: false,
              message: err.message || 'Failed to send message',
            });

            io.emit('io-error', {
              success: false,
              message: 'Error sending message',
            });
          }
        },
      );

      // ======= read message ====
      socket.on('readMessage', async (_, callback) => {
        try {

          console.log("readMessage event hitteeddd =>>>>>>>>>>>>>>>> ");
console.log("socket user =>>>>>>>>>>> ", socket.user);

          const userId = socket.user?._id;

          console.log({userId})
          if (!userId) {
            return callbackFn(callback, { success: false, message: 'Unauthorized' });
          }

          // Mark ALL unseen messages sent by others to this user as seen
          const updated = await Message.updateMany(
            {  receiver: new Types.ObjectId(userId), seen: false },
            { $set: { seen: true }, $addToSet: { readBy: userId } },
          );

          callbackFn(callback, {
            success: true,
            message: `${updated.modifiedCount} message(s) marked as read`,
          });
        } catch (err: any) {
          console.error('Socket readMessage error:', err);
          callbackFn(callback, {
            success: false,
            message: err.message || 'Failed to mark messages as read',
          });
        }
      });

      //----------------------chat list start------------------------//
      socket.on('my-chat-list', async ({}, callback) => {
        try {
          const chatList = await ChatService.getMyChatList(
            (socket as any).user._id,
            {},
          );

          const userSocket = connectedUsers.get((socket as any).user._id);

          if (userSocket) {
            io.to(userSocket.socketID).emit('chat-list', chatList);
            callbackFn(callback, { success: true, message: chatList });
          }

          callbackFn(callback, {
            success: false,
            message: 'not found your socket id.',
          });
        } catch (error: any) {
          callbackFn(callback, {
            success: false,
            message: error.message,
          });

          io.emit('io-error', { success: false, message: error.message });
        }
      });
      //----------------------chat list end------------------------//

      //-----------------------Disconnect functionlity start ------------------------//
      socket.on('disconnect', () => {
        console.log(
          `${socket.user?.name} || ${socket.user?.email} || ${socket.user?._id} just disconnected with socket ID: ${socket.id}`,
        );

        // Remove user from connectedUsers map
        for (const [key, value] of connectedUsers.entries()) {
          if (value.socketID === socket.id) {
            connectedUsers.delete(key);
            break;
          }
        }

        io.emit('onlineUser', Array.from(connectedUsers.keys()));
      });
      //-----------------------Disconnect functionlity end ------------------------//
    } catch (error) {
      console.error('-- socket.io connection error --', error);

      // throw new Error(error)
      //-----------------------Disconnect functionlity start ------------------------//
      socket.on('disconnect', () => {
        console.log(
          `${socket.user?.name} || ${socket.user?.email} || ${socket.user?._id} just disconnected with socket ID: ${socket.id}`,
        );

        // Remove user from connectedUsers map
        for (const [key, value] of connectedUsers.entries()) {
          if (value.socketID === socket.id) {
            connectedUsers.delete(key);
            break;
          }
        }
        // io.emit('onlineUser', Array.from(connectedUsers));
        io.emit('onlineUser', Array.from(connectedUsers.keys()));
      });
      //-----------------------Disconnect functionlity end ------------------------//
    }
    // ==================== try catch 1 end ==================== //
  });
};

// Export the Socket.IO instance
export { io };

export const emitNotification = async ({
  userId,
  receiverId,
  userMsg,
  type,
}: {
  userId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  userMsg?: { image: string; text: string; photos?: string[], type?: string, targetId?: string  };
  type?: string;
}): Promise<void> => {
  if (!io) {
    throw new Error('Socket.IO is not initialized');
  }

  // Get the socket ID of the specific user
  const userSocket = connectedUsers.get(receiverId.toString());

  // Fetch unread notifications count for the receiver before creating the new notification
  const unreadCount = await Notification.countDocuments({
    receiverId: receiverId,
    isRead: false, // Filter by unread notifications
  });



  // Notify the specific user
  if (userMsg && userSocket) {
    io.to(userSocket.socketID).emit(`notification`, {
      // userId,
      message: userMsg,
      type,
      statusCode: 200,
      success: true,
      unreadCount: unreadCount >= 0 ? unreadCount + 1 : 1,
      timestamp: new Date()
    });
  }

  // Save notification to the database
  const newNotification = {
    userId, // Ensure that userId is of type mongoose.Types.ObjectId
    receiverId, // Ensure that receiverId is of type mongoose.Types.ObjectId
    message: userMsg,
    type, // Use the provided type (default to "FollowRequest")
    isRead: false, // Set to false since the notification is unread initially
    timestamp: new Date(), // Timestamp of when the notification is created
  };

  // Save notification to the database
  await Notification.create(newNotification);
  
};

export const emitMessage = async(userId: string) =>{

  if (!io) {
    throw new Error('Socket.IO is not initialized');
  }

  // Get the socket ID of the specific user
  const userSocket = connectedUsers.get(userId.toString());

  const unreadCount = await Message.countDocuments({
    receiver: new Types.ObjectId(userId),
    seen: false,
  });

  // Notify the specific user
  if ( userSocket) {
    io.to(userSocket.socketID).emit(`message_count`, {
      // userId,
      // message: userMsg,
      statusCode: 200,
      success: true,
      unreadCount: unreadCount >= 0 ? unreadCount : 1,
    });
  }
}

export const sentNotificationForBookingRequest = async ({
  userId,
  receiverId,
  orderType,
  packageName,
  serviceType,
}: {
  userId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  orderType?: 'direct' | 'custom';
  packageName?: string;
  serviceType?: string;
}): Promise<void> => {
  // âœ… Fetch user info for notification
  const user = await User.findById(userId).select('name email profileImage');
  if (!user) throw new AppError(404, 'Používateľ pre notifikáciu sa nenašiel');

  // âœ… Fetch receiver info for notification
  const receiver = await User.findById(receiverId).select(
    'name email profileImage',
  );
  if (!receiver) throw new AppError(404, 'receiver not found for notification');
  // âœ… Define defaults
  const senderName = user.role === USER_ROLE.COMPANY ? user.companyName : user.name;
  const image = user.profileImage || '';
  let type: string;
  let text: string;

  // âœ… Handle notification text by order type
  switch (orderType) {
    case 'direct': {
      const safePackageName = packageName ? `"${packageName}"` : 'a package';
      type = 'DirectBookingRequest';
      text = `${senderName} poslal(a) žiadosť o objednanie balíka „${safePackageName}“.`;
      break;
    }

    case 'custom': {
      const readableType = getServiceTypeLabel(serviceType?.trim()) || 'služba';

      type = 'CustomBookingRequest';
      text = `${senderName} Vám poslal(a) nezáväzný dopyt na fotenie alebo natáčanie (${readableType}) cez Váš profil.`;
      break;
    }

    default:
      throw new AppError(
        400,
        "Invalid orderType â€” must be 'direct' or 'custom'",
      );
  }

  // âœ… Build notification payload
  const notificationPayload = {
    userId: new mongoose.Types.ObjectId(userId),
    receiverId: new mongoose.Types.ObjectId(receiverId),
    userMsg: { image, text, photos: [] },
    type,
  };

  // ðŸ”” Emit socket notification (non-blocking)
  emitNotification(notificationPayload).catch((err) =>
    console.error('Socket notification failed:', err),
  );

  // âœ‰ï¸ Send email notification to receiver (service provider)
  if (receiver.email) {
    sendBookingRequestEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      senderName: senderName || '',
      orderType: orderType as 'direct' | 'custom',
      serviceType,
      packageName,
    }).catch((err) => console.error('Email notification failed:', err));
  }

};

export const sentNotificationForOrderAccepted = async ({
  orderType,
  userId, // client ID
  receiverId, // service provider ID
  serviceType,
  title,
  packageName,
}: {
  orderType: 'direct' | 'custom';
  userId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  title: string;
  packageName?: string;
}) => {
  // Fetch client info
  const client = await User.findById(receiverId).select('companyName name email');
  if (!client) throw new AppError(404, 'Zákazník pre notifikáciu sa nenašiel');

  // Fetch service provider info
  const serviceProvider = await User.findById(userId).select(
    'name profileImage email',
  );

  if (!serviceProvider)
    throw new AppError(404, 'Profesionál pre notifikáciu sa nenašiel');

  const image = serviceProvider.profileImage || '';
  let text = '';
  let type = '';

  // Build notification text
  if (orderType === 'direct') {
    const pkgText = packageName ? `"${packageName}"` : 'Váš balík';
    text = `${serviceProvider.name} prijal(a) Vašu žiadosť o objednanie balíka ${pkgText}. Pokračujte k platbe, aby ste objednávku potvrdili.`;
    type = 'DirectBookingAccepted';
  } else {
    const readableType = title ||  getServiceTypeLabel(serviceType?.trim()) || 'fotenie/natáčanie';
    text = `${serviceProvider.name} pripravil(a) cenovú ponuku na základe Vášho nezáväzného dopytu (${readableType}). Objednávku potvrdíte zaplatením.`;
    type = 'CustomBookingAccepted';
  }

  const notificationPayload = {
    userId: userId, // sender = service provider
    receiverId: receiverId, // receiver = client
    userMsg: { image, text, photos: [] },
    type,
  };

  // ðŸ”” Emit socket notification (non-blocking)
  emitNotification(notificationPayload).catch((err) =>
    console.error('Socket notification failed:', err),
  );

  // âœ‰ï¸ Send email notification to client
  if (client.email) {
    sendOrderAcceptedEmail({
      sentTo: client.email,
      clientName: client.companyName ||  client.name || '',
      serviceProviderName: serviceProvider.name || '',
      orderType,
      serviceType,
      title,
      packageName,
    }).catch((err) => console.error('Email notification failed:', err));
  }


};

export const sentNotificationForPaymentSuccess = async ({
  orderType,
  userId, // client ID
  receiverId, // service provider ID
  title,
  serviceType,
  packageName,
  eventDate,
}: {
  orderType: 'direct' | 'custom';
  userId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  title: string;
  serviceType?: string;
  packageName?: string;
  eventDate?: Date;
}) => {
  // Fetch client info
  const client = await User.findById(userId).select('name email profileImage');
  if (!client) throw new AppError(404, 'Zákazník pre notifikáciu sa nenašiel');

  // Fetch service provider info
  const serviceProvider = await User.findById(receiverId).select(
    'name email profileImage',
  );
  if (!serviceProvider)
    throw new AppError(404, 'Profesionál pre notifikáciu sa nenašiel');

  const image = client.profileImage || '';
  let text = '';
  let type = '';

  // Build notification text
  if (orderType === 'direct') {
    const pkgText = packageName ? `"${packageName}"` : 'Váš balík';
    text = `${client.name} úspešne zaplatil(a) za balík ${pkgText}. Objednávka práve prebieha.`;
    type = 'DirectBookingInProgress';
  } else {
    const readableType = getServiceTypeLabel(serviceType?.trim()) || 'fotenie/natáčanie';

    text = `${client.name} zaplatil(a) za individuálnu foto/video objednávku (${readableType}). Práca na objednávke prebieha.`;
    type = 'CustomBookingInProgress';
  }

  const notificationPayload = {
    userId, // sender = client
    receiverId, // receiver = service provider
    userMsg: { image, text, photos: [] },
    type,
  };

  // ðŸ”” Emit socket notification (non-blocking)
  emitNotification(notificationPayload).catch((err) =>
    console.error('Socket notification failed:', err),
  );

  // âœ‰ï¸ Send email notification to service provider
  if (serviceProvider.email) {
    sendPaymentSuccessEmail({
      sentTo: serviceProvider.email,
      receiverName: serviceProvider.name || '',
      clientName: client.name || '',
      title,
      orderType,
      serviceType,
      packageName,
      eventDate,
    }).catch((err) => console.error('Email notification failed:', err));
  }

};

export const sentNotificationForDeliveryRequest = async ({
  orderType,
  userId, // sender = service provider
  receiverId, // receiver = client
  serviceType,
  packageName,
  deliveryLink,
  deliveryMessage,
}: {
  orderType: 'direct' | 'custom';
  userId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  packageName?: string;
  deliveryLink: string;
  deliveryMessage?: string;
}) => {

  const [sender, receiver] = await Promise.all([
      User.findById(userId).select('name profileImage'),
      User.findById(receiverId).select('name email'),
    ]);

  console.log("receiver email =>>> ", receiver)

  if (!sender || !receiver)
    throw new AppError(404, 'Používateľ pre notifikáciu sa nenašiel');

  const text =
    orderType === 'direct'
      ? `${sender.name} odovzdal(a) hotovú prácu k objednávke ${serviceType || 'Objednávka'}. Skontrolujte ju a potvrďte prevzatie.`
      : `${sender.name} odoslal(a) hotovú prácu k individuálnej objednávke ${serviceType || 'fotenia/natáčania'}. Skontrolujte ju.`;

  const notificationPayload = {
    userId, // sender = service provider
    receiverId, // receiver = client
    userMsg: { image: sender.profileImage || '', text, photos: [] },
    type: 'DeliveryRequest'
  };

  // ðŸ”” Emit socket notification
  emitNotification(notificationPayload).catch((err) =>
    console.error('Socket notification failed:', err),
  );

  // âœ‰ï¸ Send email
  if (receiver.email) {
    sendDeliveryRequestEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      senderName: sender.name || '',
      orderType,
      serviceType,
      packageName,
      deliveryLink, 
      deliveryMessage
    }).catch((err) => console.error('Email notification failed:', err));
  }

};

export const sentNotificationForDeliveryAccepted = async ({
  orderType,
  userId, // sender = client
  receiverId, // receiver = service provider
  serviceType,
  packageName,
}: {
  orderType: 'direct' | 'custom';
  userId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  packageName?: string;
}) => {
  // ðŸ”¹ Fetch sender (client) and receiver (service provider)
  const sender = await User.findById(userId).select('name profileImage');
  const receiver = await User.findById(receiverId).select('name email');

  if (!sender || !receiver)
    throw new AppError(404, 'Používateľ pre notifikáciu sa nenašiel');

  // ðŸ”¹ Build notification message
  const text =
    orderType === 'direct'
      ? `${sender.name} potvrdil(a) prevzatie hotovej práce k objednávke ${getServiceTypeLabel(serviceType?.trim()) || 'Objednávka'}${packageName ? ` (${packageName})` : ''}. Výborne!`
      : `${sender.name} potvrdil(a) prevzatie hotovej práce k individuálnej objednávke ${getServiceTypeLabel(serviceType?.trim()) || 'fotenia/natáčania'}. Gratulujeme!`;

  const notificationPayload = {
    userId, // sender = client
    receiverId, // receiver = service provider
    userMsg: { image: sender.profileImage || '', text, photos: [] },
    type: 'DeliveryAccepted',
  };

  // ðŸ”” Emit real-time notification
  emitNotification(notificationPayload).catch((err) =>
    console.error('Socket notification failed:', err),
  );

  // âœ‰ï¸ Send email notification
  if (receiver.email) {
    sendDeliveryAcceptedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      clientName: sender.name || '',
      serviceType,
      packageName,
    }).catch((err) => console.error('Email notification failed:', err));
  }

};

export const sentNotificationForReviewRequest = async ({
  customerId,
  serviceProviderId,
  serviceType,
  packageName,
}: {
  customerId: mongoose.Types.ObjectId;
  serviceProviderId: mongoose.Types.ObjectId;
  serviceType?: string;
  packageName?: string;
}) => {
  const serviceProvider = await User.findById(serviceProviderId).select('name profileImage');
  const customer = await User.findById(customerId).select('name email emailNotificationsEnabled');

  if (!serviceProvider || !customer) return;

  const text = `Vaša objednávka od ${serviceProvider.name} bola dokončená. Podeľte sa o svoju skúsenosť v recenzii.`;

  const notificationPayload = {
    userId: serviceProviderId, // actor = service provider whose order was delivered
    receiverId: customerId, // receiver = customer who should leave the review
    userMsg: { image: serviceProvider.profileImage || '', text, photos: [] },
    type: 'ReviewRequest',
  };

  emitNotification(notificationPayload).catch((err) =>
    console.error('Socket notification failed:', err),
  );

  if (customer.email && customer.emailNotificationsEnabled !== false) {
    sendReviewRequestEmail({
      sentTo: customer.email,
      receiverName: customer.name || '',
      serviceProviderName: serviceProvider.name || '',
      serviceType,
      packageName,
    }).catch((err) => console.error('Email notification failed:', err));
  }
};

export const sentNotificationForOrderDeclined = async ({
  orderType,
  userId, // sender = client
  receiverId, // receiver = service provider
  serviceType,
  packageName,
  status = 'declined',
  reason,
}: {
  orderType: 'direct' | 'custom';
  userId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  packageName?: string;
  status?: 'declined' | 'deliveryRequestDeclined';
  reason?: string;
}) => {

  const sender = await User.findById(userId).select('name email profileImage');
  const receiver = await User.findById(receiverId).select('name email');

  if (!sender || !receiver)
    throw new AppError(404, 'Používateľ pre notifikáciu sa nenašiel');

  const levelType = getServiceTypeLabel(serviceType?.trim());

  const text =
    status === 'deliveryRequestDeclined'
      ? `${sender.name} odmietol/odmietla prevzatie hotovej práce k objednávke ${orderType === 'direct' ? packageName || levelType || 'Objednávka' : `individuálna ${levelType || 'objednávka'}`}.`
      : orderType === 'direct'
        ? `${sender.name} odmietol/odmietla Vašu žiadosť o balík${levelType ? ` služby ${levelType}` : ''}.`
        : `${sender.name} odmietol/odmietla Váš nezáväzný dopyt na ${levelType || 'fotenie/natáčanie'}.`;

  const notificationPayload = {
    userId,
    receiverId,
    userMsg: { image: sender.profileImage || '', text, photos: [] },
    type: status === 'deliveryRequestDeclined' ? 'DeliveryRequestDeclined' : 'OrderDeclined',
  };

  // Emit socket notification
  emitNotification(notificationPayload).catch((err) =>
    console.error('Socket notification failed:', err),
  );

  // Send email
  if (receiver.email) {
    sendOrderDeclinedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      senderName: sender.name || '',
      orderType,
      serviceType,
      packageName,
      status,
      reason,
    }).catch((err) => console.error('Email notification failed:', err));
  }

};

export const sentNotificationForOrderCancelled = async ({
  orderType,
  cancelledBy,
  receiverId,
  title,
  serviceType,
  packageName,
}: {
  orderType: 'direct' | 'custom';
  cancelledBy: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  title: string;
  serviceType?: string;
  packageName?: string;
}) => {
  const sender = await User.findById(cancelledBy).select('name profileImage');
  const receiver = await User.findById(receiverId).select('name email');

  if (!sender || !receiver) return;

  let levelType = packageName || getServiceTypeLabel(serviceType?.trim());

  const text =
    orderType === 'direct'
      ? `${sender.name} zrušil(a) objednávku ${packageName || levelType || 'Objednávka'}.'}.`
      : `${sender.name} zrušil(a) Vašu individuálnu objednávku ${levelType || 'fotenia/natáčania'}.`;

  const payload = {
    userId: cancelledBy,
    receiverId,
    userMsg: {
      image: sender.profileImage || '',
      text,
      photos: [],
    },
    type: 'OrderCancelled',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendOrderCancelledEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      senderName: sender.name || '',
      title,
      orderType,
      serviceType,
      packageName,
    }).catch((err) => console.error('Email failed:', err));
  }

};


export const sentNotificationForCancelRequest = async ({
  orderType,
  requestedBy,
  receiverId,
  serviceType,
  title,
  reason,
  receiverIsClient,
}: {
  orderType: 'direct' | 'custom';
  requestedBy: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  title: string;
  reason?: string;
  receiverIsClient?: boolean; // true when the professional asked and the customer receives it
}) => {
  const sender = await User.findById(requestedBy).select('name profileImage');
  const receiver = await User.findById(receiverId).select('name email role');

  if (!sender || !receiver) return;

  let levelType = title || getServiceTypeLabel(serviceType?.trim());

  const text =
    orderType === 'direct'
      ? `${sender.name} požiadal(a) o zrušenie objednávky ${levelType || 'Objednávka'}${reason ? `: „${reason}“` : '.'}`
      : `${sender.name} požiadal(a) o zrušenie Vašej individuálnej objednávky ${levelType || 'fotenia/natáčania'}${reason ? `: „${reason}“` : '.'}`;

  const payload = {
    userId: requestedBy,
    receiverId,
    userMsg: {
      image: sender.profileImage || '',
      text,
      photos: [],
    },
    type: 'CancelRequest',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendCancelRequestEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      requesterName: sender.name || '',
      serviceType,
      title,
      reason,
      receiverRole: receiver.role,
      receiverIsClient,
    }).catch((err) => console.error('Cancel request email failed:', err));
  }
};

export const sentNotificationForWorkshopCompletedToInstructor = async ({
  instructorId,
  workshopTitle,
}: {
  instructorId: mongoose.Types.ObjectId;
  workshopTitle: string;
}) => {
  const text = `Váš kurz "${workshopTitle}" bol úspešne ukončený. Záverečná faktúra bola vystavená. Peniaze vám budú odoslané na účet do 15 kalendárnych dní.`;

  const payload = {
    userId: instructorId,
    receiverId: instructorId,
    userMsg: { image: '', text, photos: [] },
    type: 'WorkshopCompleted',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));
};

export const sentNotificationForWorkshopCompletedToClient = async ({
  clientId,
  workshopTitle,
}: {
  clientId: mongoose.Types.ObjectId;
  workshopTitle: string;
}) => {
  const text = `Kurz "${workshopTitle}" bol úspešne ukončený. Vašu záverečnú faktúru nájdete vo vašom profile.`;

  const payload = {
    userId: clientId,
    receiverId: clientId,
    userMsg: { image: '', text, photos: [] },
    type: 'WorkshopCompleted',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));
};


export const sentNotificationForProfileDeclined = async ({
  receiverId,
  reason,
  user
}: {
  receiverId: mongoose.Types.ObjectId;
  reason: string;
  user: any;
}) => {


  if (!user) return;

  const text = `Overenie Vášho profesionálneho profilu bolo zamietnuté. Dôvod: „${reason}“`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: {
      image: '',
      text,
      photos: [],
    },
    type: 'ProfileDeclined',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (user.email) {
    await profileDeclinedEmail({
      sentTo: user.email,
      name: user.name || '',
      reason,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForAccountDeleteRequest = async ({
  userId,
  reason,
}: {
  userId: mongoose.Types.ObjectId;
  reason?: string;
}) => {
  const user = await User.findById(userId).select('name profileImage');
  const admins = await User.find({ role: { $in: [ USER_ROLE.ADMIN, USER_ROLE.SUPER_ADMIN]},isDeleted: false }).select('_id email');

  console.log("admins =>> ", admins)
  if (!user || !admins.length) return;

  const text = `${user.name} požiadal(a) o odstránenie svojho účtu.${reason ? ` Dôvod: „${reason}“` : ''}`;


   await Promise.all(
    admins.map(async (admin) => {
      // 🔔 In-app/socket notification
      await emitNotification({
        userId,
        receiverId: admin._id as any,
        userMsg: {
          image: user.profileImage || '',
          text,
          photos: [],
        },
        type: 'AccountDeleteRequest',
      }).catch((err) =>
        console.error('Socket notification failed:', err),
      );

      // 📧 Email notification
      if (admin.email) {
        console.log("admin email ==>>> ", admin.email)
        await accountDeleteRequestAdminEmail({
          sentTo: admin.email,
          name: user.name ,
          reason,
        }).catch((err) =>
          console.error(
            `Account delete request email failed for ${admin.email}:`,
            err,
          ),
        );
      }
    }),
  );
};

export const sentNotificationForSubscriptionCancelledByAdmin = async ({
  userId,
  reason,
}: {
  userId: mongoose.Types.ObjectId;
  reason?: string;
}) => {
  const user = await User.findById(userId).select('name email');

  if (!user) return;

  const text = `Služba Odporúča Frafol bola zrušená administrátorom.${reason ? ` Dôvod: "${reason}"` : ''}`;

  const payload = {
    userId,
    receiverId: userId,
    userMsg: { image: '', text, photos: [] },
    type: 'AdminNotice',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (user.email) {
    frafolChoiceCancelledByAdminEmail({
      sentTo: user.email,
      name: user.name || 'User',
      reason,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForCommunityRejected = async ({
  receiverId,
  communityTitle,
  reason,
}: {
  receiverId: mongoose.Types.ObjectId;
  communityTitle: string;
  reason: string;
}) => {
  const receiver = await User.findById(receiverId).select('name email');

  if (!receiver) return;

  const text = `Váš príspevok vo fóre „${communityTitle}“ bol zamietnutý administrátorom. Dôvod: „${reason}“`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: {
      image: '',
      text,
      photos: [],
    },
    type: 'CommunityRejected',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendBookingNotificationEmail({
      sentTo: receiver.email,
      subject: 'Váš príspevok vo fóre bol zamietnutý',
      userName: receiver.name || '',
      messageText: text,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForCommunityDeleted = async ({
  receiverId,
  communityTitle,
  reason,
}: {
  receiverId: mongoose.Types.ObjectId;
  communityTitle: string;
  reason: string;
}) => {
  const receiver = await User.findById(receiverId).select('name email');

  if (!receiver) return;

  const text = `Váš príspevok vo fóre „${communityTitle}“ bol odstránený administrátorom. Dôvod: „${reason}“`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: {
      image: '',
      text,
      photos: [],
    },
    type: 'CommunityDeleted',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendBookingNotificationEmail({
      sentTo: receiver.email,
      subject: 'Your Community Post Has Been Removed',
      userName: receiver.name || '',
      messageText: text,
    }).catch((err) => console.error('Email failed:', err));
  }
};


// export const sentNotificationForCommentOrReply = async ({
//   actorId,
//   receiverId,
//   communityTitle,
//   isReply,
//   commentText,
// }: {
//   actorId: mongoose.Types.ObjectId;
//   receiverId: mongoose.Types.ObjectId;
//   communityTitle: string;
//   isReply: boolean;
//   commentText: string;
// }) => {

//   console.log("sent notification =>>>> ", {
//   actorId,
//   receiverId,
//   communityTitle,
//   isReply,
//   commentText,
// })

//   if (actorId.toString() === receiverId.toString()) {
//       console.log("Skipping notification: actor and receiver are same user");
//       return;
//     }

//   const actor = await User.findById(actorId).select('name profileImage ');
//   const receiver = await User.findById(receiverId).select('name email emailNotificationsEnabled');

//   if (!actor || !receiver) return;

//   const text = isReply
//     ? `${actor.name} odpovedal(a) na komentár k Vášmu príspevku "${communityTitle}": "${commentText}"`
//     : `${actor.name} okomentoval(a) Váš príspevok "${communityTitle}": "${commentText}"`;

//   const payload = {
//     userId: actorId,
//     receiverId,
//     userMsg: {
//       image: actor.profileImage || '',
//       text,
//       photos: [],
//     },
//     type: isReply ? 'CommentReply' : 'NewComment',
//   };

//   console.log({
//   actorId,
//   receiverId,
//   communityTitle,
//   isReply,
//   commentText,
// })
//   console.log("payload of sent notificatio=>>> ", payload)

//   await emitNotification(payload).catch((err) =>
//     console.error('Socket error:', err),
//   );

//   if (receiver.email && receiver.emailNotificationsEnabled !== false) {
//     sendCommentOrReplyEmail({
//       sentTo: receiver.email,
//       receiverId: receiver._id.toString(),
//       receiverName: receiver.name || '',
//       actorName: actor.name || '',
//       communityTitle,
//       commentText,
//       isReply,
//     }).catch((err) => console.error('Email failed:', err));
//   }
// };

export const sentNotificationForCommentOrReply = async ({
  actorId,
  receiverId,
  communityId,
  communityTitle,
  isReply,
  commentText,
}: {
  actorId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  communityId: string;
  communityTitle: string;
  isReply: boolean;
  commentText: string;
}) => {
  try {
    // Do not send notification/email to yourself
    if (actorId.toString() === receiverId.toString()) {
      console.log("Skipping notification: actor and receiver are same user");
      return;
    }

    // Get actor information
    const actor = await User.findById(actorId)
      .select("name profileImage")
      .lean();

    // Get receiver information
    const receiver = await User.findById(receiverId)
      .select("name email emailNotificationsEnabled")
      .lean();

    if (!actor) {
      console.error("Actor not found:", actorId);
      return;
    }

    if (!receiver) {
      console.error("Receiver not found:", receiverId);
      return;
    }

    console.log("=== COMMENT/REPLY NOTIFICATION ===");
    console.log("Actor:", {
      id: actorId.toString(),
      name: actor.name,
    });

    console.log("Receiver:", {
      id: receiverId.toString(),
      name: receiver.name,
      email: receiver.email,
      emailNotificationsEnabled: receiver.emailNotificationsEnabled,
    });

    console.log("Is Reply:", isReply);
    console.log("Community:", communityTitle);
    console.log("Comment:", commentText);

    const text = isReply
      ? `${actor.name} odpovedal(a) na komentár k Vášmu príspevku "${communityTitle}": "${commentText}"`
      : `${actor.name} okomentoval(a) Váš príspevok "${communityTitle}": "${commentText}"`;

    // =========================
    // SOCKET NOTIFICATION
    // =========================

    const payload = {
      userId: actorId,
      receiverId,
      userMsg: {
        image: actor.profileImage || "",
        text,
        photos: [],
        targetId: communityId,
      },
      type: isReply ? "CommentReply" : "NewComment",
    };

    await emitNotification(payload).catch((err) => {
      console.error("Socket notification failed:", err);
    });

    // =========================
    // EMAIL NOTIFICATION
    // =========================

    if (!receiver.email) {
      console.log("Email not sent: receiver has no email");
      return;
    }

    if (receiver.emailNotificationsEnabled === false) {
      console.log(
        "Email not sent: receiver disabled email notifications"
      );
      return;
    }

    console.log("Sending email to:", receiver.email);

    try {
      await sendCommentOrReplyEmail({
        sentTo: receiver.email,
        receiverId: receiver._id.toString(),
        receiverName: receiver.name || "",
        actorName: actor.name || "",
        communityId,
        communityTitle,
        commentText,
        isReply,
      });

      console.log("✅ Comment/reply email sent successfully");
    } catch (error) {
      console.error("❌ Comment/reply email failed:", error);
    }
  } catch (error) {
    console.error(
      "❌ sentNotificationForCommentOrReply failed:",
      error
    );
  }
};


export const sentNotificationForCancelRequestDeclined = async ({
  declinedBy,
  receiverId,
  serviceType,
  title,
  reason,
  eventDate,
}: {
  declinedBy: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  title: string
  reason?: string;
  eventDate?: Date;
}) => {
  const sender = await User.findById(declinedBy).select('name profileImage');
  const receiver = await User.findById(receiverId).select('name email role');

  if (!sender || !receiver) return;

  const text = `${sender.name} odmietol/odmietla Vašu žiadosť o zrušenie objednávky ${title || serviceType || 'Objednávka'}${reason ? `. Dôvod: „${reason}“` : '.'}`;

  const payload = {
    userId: declinedBy,
    receiverId,
    userMsg: { image: sender.profileImage || '', text, photos: [] },
    type: 'CancelRequestDeclined',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendCancelRequestDeclinedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      declinedByName: sender.name || '',
      serviceType,
      title,
      reason,
      receiverRole: receiver.role,
      eventDate,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForExtensionRequest = async ({
  requestedBy,
  receiverId,
  serviceType,
  reason,
  packageName
}: {
  requestedBy: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  reason?: string;
  packageName?: string;
}) => {
  const sender = await User.findById(requestedBy).select('name profileImage');
  const receiver = await User.findById(receiverId).select('name email');

  if (!sender || !receiver) return;

  const text = `${sender.name} požiadal(a) o predĺženie termínu odovzdania k objednávke ${packageName ||getServiceTypeLabel(serviceType?.trim()) || 'Objednávka'}${reason ? `: „${reason}“` : '.'}`;

  const payload = {
    userId: requestedBy,
    receiverId,
    userMsg: { image: sender.profileImage || '', text, photos: [] },
    type: 'ExtensionRequest',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendExtensionRequestEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      senderName: sender.name || '',
      serviceType,
      reason,
      packageName
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForExtensionAccepted = async ({
  acceptedBy,
  receiverId,
  serviceType,
  newDeliveryDate,
}: {
  acceptedBy: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  newDeliveryDate?: Date;
}) => {
  const sender = await User.findById(acceptedBy).select('name profileImage');
  const receiver = await User.findById(receiverId).select('name email');

  if (!sender || !receiver) return;

  const dateStr = newDeliveryDate
    ? new Date(newDeliveryDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    : 'nový termín';

  const text = `${sender.name} schválil(a) predĺženie termínu odovzdania k objednávke ${getServiceTypeLabel(serviceType?.trim()) || 'Objednávka'}. Nový termín odovzdania: ${dateStr}.`;

  const payload = {
    userId: acceptedBy,
    receiverId,
    userMsg: { image: sender.profileImage || '', text, photos: [] },
    type: 'ExtensionAccepted',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendExtensionAcceptedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      senderName: sender.name || '',
      serviceType,
      newDeliveryDate,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForExtensionRejected = async ({
  rejectedBy,
  receiverId,
  serviceType,
  title,
  reason,
}: {
  rejectedBy: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  serviceType?: string;
  title: string;
  reason?: string;
}) => {
  const sender = await User.findById(rejectedBy).select('name profileImage');
  const receiver = await User.findById(receiverId).select('name email');

  if (!sender || !receiver) return;

  const text = `${sender.name} odmietol/odmietla predĺženie termínu odovzdania k objednávke ${title || getServiceTypeLabel(serviceType?.trim()) || 'Objednávka'}${reason ? `. Dôvod: „${reason}“` : '.'}`;

  const payload = {
    userId: rejectedBy,
    receiverId,
    userMsg: { image: sender.profileImage || '', text, photos: [] },
    type: 'ExtensionRejected',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendExtensionRejectedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      senderName: sender.name || '',
      serviceType,
      title,
      reason,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForGearMarketplaceApproved = async ({
  receiverId,
  itemName,
}: {
  receiverId: mongoose.Types.ObjectId;
  itemName: string;
}) => {
  const receiver = await User.findById(receiverId).select('name email');
  if (!receiver) return;

  const text = `Vaše príslušenstvo "${itemName}"  bolo schválené a je teraz dostupné na Frafol bazáre.`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: { image: '', text, photos: [] },
    type: 'GearMarketplaceApproved',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (receiver.email) {
    sendGearMarketplaceApprovedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      itemName,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForGearMarketplaceDeclined = async ({
  receiverId,
  itemName,
  reason,
}: {
  receiverId: mongoose.Types.ObjectId;
  itemName: string;
  reason?: string;
}) => {
  const receiver = await User.findById(receiverId).select('name email');
  if (!receiver) return;

  const text = `Vaše príslušenstvo „${itemName}“ nebolo schválené na zverejnenie v bazári FRAFOL${reason ? `. Dôvod: „${reason}“` : '.'}`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: { image: '', text, photos: [] },
    type: 'GearMarketplaceDeclined',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (receiver.email) {
    sendGearMarketplaceDeclinedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      itemName,
      reason,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForGearOrderPayoutCompleted = async ({
  sellerId,
  orderId,
  itemName,
  netAmount,
}: {
  sellerId: mongoose.Types.ObjectId;
  orderId: string;
  itemName?: string;
  netAmount?: number;
}) => {
  const seller = await User.findById(sellerId).select('name email');

  if (!seller) return;

  const text = `Platba za objednávku z bazára${itemName ? ` „${itemName}“` : ''} (číslo objednávky: ${orderId}) bola odoslaná.
`;

  const payload = {
    userId: sellerId,
    receiverId: sellerId,
    userMsg: { image: '', text, photos: [] },
    type: 'GearOrderPayoutCompleted',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (seller.email) {
    sendGearOrderPayoutCompletedEmail({
      sentTo: seller.email,
      receiverName: seller.name || '',
      orderId,
      itemName,
      netAmount,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForWorkshopPayoutCompleted = async ({
  instructorId,
  orderId,
  workshopTitle,
  amount,
}: {
  instructorId: mongoose.Types.ObjectId;
  orderId: string;
  workshopTitle?: string;
  amount?: number;
}) => {
  const instructor = await User.findById(instructorId).select('name email');

  if (!instructor) return;

  const text = `Platba za kurz${workshopTitle ? ` „${workshopTitle}“` : ''} (číslo objednávky: ${orderId}) bola odoslaná.`;

  const payload = {
    userId: instructorId,
    receiverId: instructorId,
    userMsg: { image: '', text, photos: [] },
    type: 'WorkshopPayoutCompleted',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (instructor.email) {
    sendWorkshopPayoutCompletedEmail({
      sentTo: instructor.email,
      receiverName: instructor.name || '',
      orderId,
      workshopTitle,
      amount,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForEventOrderPayoutCompleted = async ({
  serviceProviderId,
  userId,
  orderId,
  orderType,
  serviceType,
  packageName,
  netAmount,
}: {
  serviceProviderId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  orderId: string;
  orderType: 'direct' | 'custom';
  serviceType?: string;
  packageName?: string;
  netAmount?: number;
}) => {
  const serviceProvider = await User.findById(serviceProviderId).select('name email');

  if (!serviceProvider) return;

  const orderLabel = orderType === 'direct'
    ? packageName || serviceType || 'Objednávka'
    : `${packageName} || 'Rezervácia'}`;

  const text = `Platba za ${orderLabel} (číslo objednávky: ${orderId}) bola odoslaná.
`;

  const payload = {
    userId: userId,
    receiverId: serviceProviderId,
    userMsg: { image: '', text, photos: [] },
    type: 'EventOrderPayoutCompleted',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  console.log("service provider =>>> ", serviceProvider)

  if (serviceProvider.email) {
    sendEventOrderPayoutCompletedEmail({
      sentTo: serviceProvider.email,
      receiverName: serviceProvider.name || '',
      orderId,
      orderType,
      serviceType,
      packageName,
      netAmount,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForEventOrderRefundCompleted = async ({
  customerId,
  orderId,
  title,
  amount,
}: {
  customerId: mongoose.Types.ObjectId;
  orderId: string;
  title?: string;
  amount?: number;
}) => {
  const customer = await User.findById(customerId).select('name email');

  if (!customer) return;

  const text = `Vrátenie platby za zrušenú objednávku${title ? ` „${title}“` : ''} (číslo objednávky: ${orderId}) bolo dokončené${amount !== undefined ? `. Vrátená suma: ${amount.toFixed(2)} EUR` : ''}.`;

  const payload = {
    userId: customerId,
    receiverId: customerId,
    userMsg: { image: '', text, photos: [] },
    type: 'EventOrderRefundCompleted',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (customer.email) {
    sendEventOrderRefundCompletedEmail({
      sentTo: customer.email,
      receiverName: customer.name || '',
      orderId,
      title,
      amount,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForGearOrderRefundCompleted = async ({
  customerId,
  orderId,
  itemName,
  amount,
}: {
  customerId: mongoose.Types.ObjectId;
  orderId: string;
  itemName?: string;
  amount?: number;
}) => {
  const customer = await User.findById(customerId).select('name email');

  if (!customer) return;

  const text = `Vrátenie platby za zrušenú objednávku${itemName ? ` „${itemName}“` : ''} (číslo objednávky: ${orderId}) bolo dokončené${amount !== undefined ? `. Vrátená suma: ${amount.toFixed(2)} EUR` : ''}.`;

  const payload = {
    userId: customerId,
    receiverId: customerId,
    userMsg: { image: '', text, photos: [] },
    type: 'GearOrderRefundCompleted',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (customer.email) {
    sendEventOrderRefundCompletedEmail({
      sentTo: customer.email,
      receiverName: customer.name || '',
      orderId,
      title: itemName,
      amount,
    }).catch((err) => console.error('Email failed:', err));
  }
};

// 🤖 Automatic lifecycle notifications — both parties get an in-app notification AND an email.
// "client" and "professional" are the two parties of the order (for gear: buyer and seller).
const notifyBothParties = async ({
  clientId,
  professionalId,
  type,
  clientText,
  professionalText,
  sendClientEmail,
  sendProfessionalEmail,
  emit = emitNotification,
}: {
  emit?: typeof emitNotification;
  clientId: mongoose.Types.ObjectId;
  professionalId: mongoose.Types.ObjectId;
  type: string;
  clientText: string;
  professionalText: string;
  sendClientEmail: (u: { email: string; name: string }) => Promise<void>;
  sendProfessionalEmail: (u: { email: string; name: string }) => Promise<void>;
}) => {
  const [client, professional] = await Promise.all([
    User.findById(clientId).select('name email'),
    User.findById(professionalId).select('name email'),
  ]);

  // Each party is handled independently so one failure never blocks the other
  const parties = [
    { user: client, other: professionalId, text: clientText, sendEmail: sendClientEmail, receiverId: clientId },
    { user: professional, other: clientId, text: professionalText, sendEmail: sendProfessionalEmail, receiverId: professionalId },
  ];

  await Promise.all(
    parties.map(async ({ user, other, text, sendEmail, receiverId }) => {
      if (!user) return;

      await emit({
        userId: other,
        receiverId,
        userMsg: { image: '', text, photos: [] },
        type,
      }).catch((err) => console.error('Socket error:', err));

      if (user.email) {
        await sendEmail({ email: user.email, name: user.name || '' }).catch((err) =>
          console.error('Email failed:', err),
        );
      }
    }),
  );
};

// Unpaid package/custom order cancelled automatically after 72 hours
export const sentNotificationForOrderAutoCancelled = async ({
  clientId,
  professionalId,
  orderId,
  title,
  kind = 'event',
  emit,
}: {
  clientId: mongoose.Types.ObjectId;
  professionalId: mongoose.Types.ObjectId;
  orderId: string;
  title?: string;
  kind?: 'event' | 'gear'; // event: 72h after acceptance, gear: 7 days after the order
  emit?: typeof emitNotification; // injectable for tests
}) => {
  const name = title ? ` „${title}“` : '';
  const deadline = kind === 'gear' ? '7 dní' : '72 hodín';

  await notifyBothParties({
    emit,
    clientId,
    professionalId,
    type: kind === 'gear' ? 'GearOrderCancelled' : 'OrderCancelled',
    clientText: `Vaša objednávka${name} (${orderId}) bola automaticky zrušená, pretože platba nebola prijatá do ${deadline}.`,
    professionalText: `Objednávka${name} (${orderId}) bola automaticky zrušená, pretože klient neuhradil platbu do ${deadline}.`,
    sendClientEmail: ({ email, name: receiverName }) =>
      sendOrderAutoCancelledEmail({ sentTo: email, receiverName, recipientRole: 'client', orderId, title, kind }),
    sendProfessionalEmail: ({ email, name: receiverName }) =>
      sendOrderAutoCancelledEmail({ sentTo: email, receiverName, recipientRole: 'professional', orderId, title, kind }),
  });


  
};

// Reminder to the CLIENT, 48 hours before the order is delivered automatically.
// In-app notification (stored + emitted live over the socket) and email.
export const sentNotificationForAutoDeliveryReminder = async ({
  kind,
  clientId,
  professionalId,
  orderId,
  title,
  emit = emitNotification,
}: {
  kind: 'event' | 'gear';
  clientId: mongoose.Types.ObjectId;
  professionalId: mongoose.Types.ObjectId;
  orderId: string;
  title?: string;
  emit?: typeof emitNotification; // injectable for tests
}) => {
  const client = await User.findById(clientId).select('name email role');
  if (!client) return;

  const name = title ? ` „${title}“` : '';
  const text = `Pripomienka: objednávka${name} (${orderId}) bude po nasledujúcich 48 hodinách automaticky doručená. Skontrolujte prosím odovzdanú prácu a pred uplynutím tejto lehoty ju potvrďte alebo podnikne potrebné kroky.`;

  await emit({
    userId: professionalId,
    receiverId: clientId,
    userMsg: { image: '', text, photos: [] },
    type: kind === 'gear' ? 'GearDeliveryRequest' : 'DeliveryRequest',
  }).catch((err) => console.error('Socket error:', err));

  if (client.email) {
    await sendAutoDeliveryReminderEmail({
      sentTo: client.email,
      receiverName: client.name || '',
      orderId,
      title,
      kind,
      receiverRole: (client as any).role,
    }).catch((err) => console.error('Email failed:', err));
  }
};

// Order (package / custom / marketplace) delivered automatically 168 hours after the delivery request
export const sentNotificationForOrderAutoDelivered = async ({
  kind,
  clientId,
  professionalId,
  orderId,
  title,
  emit,
}: {
  kind: 'event' | 'gear';
  clientId: mongoose.Types.ObjectId;
  professionalId: mongoose.Types.ObjectId;
  orderId: string;
  title?: string;
  emit?: typeof emitNotification; // injectable for tests
}) => {
  const name = title ? ` „${title}“` : '';

  await notifyBothParties({
    emit,
    clientId,
    professionalId,
    type: kind === 'gear' ? 'GearDeliveryAccepted' : 'DeliveryAccepted',
    clientText: `Objednávka${name} (${orderId}) bola automaticky označená ako doručená, pretože ste ju nepotvrdili do 7 dní.`,
    professionalText: `Objednávka${name} (${orderId}) bola automaticky označená ako doručená, pretože klient ju nepotvrdil do 7 dní. Platba vám bude uvoľnená do 15 kalendárnych dní.`,
    sendClientEmail: ({ email, name: receiverName }) =>
      sendOrderAutoDeliveredEmail({ sentTo: email, receiverName, recipientRole: 'client', orderId, title, kind }),
    sendProfessionalEmail: ({ email, name: receiverName }) =>
      sendOrderAutoDeliveredEmail({ sentTo: email, receiverName, recipientRole: 'professional', orderId, title, kind }),
  });
};

export const sentNotificationForGearDeliveryRequest = async ({
  sellerId,
  clientId,
  itemName,
}: {
  sellerId: mongoose.Types.ObjectId;
  clientId: mongoose.Types.ObjectId;
  itemName?: string;
}) => {
  const seller = await User.findById(sellerId).select('name profileImage');
  const client = await User.findById(clientId).select('name email role');

  if (!seller || !client) return;

  const text = `${seller.name} označil(a) objednávku príslušenstva${itemName ? ` „${itemName}“` : ''} ako odovzdanú. Po prevzatí, prosím, potvrďte doručenie.`;

  const payload = {
    userId: sellerId,
    receiverId: clientId,
    userMsg: { image: seller.profileImage || '', text, photos: [] },
    type: 'GearDeliveryRequest',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (client.email) {
    sendGearDeliveryRequestEmail({
      sentTo: client.email,
      receiverName: client.name || '',
      receiverRole: client.role,
      senderName: seller.name || '',
      itemName,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForGearDeliveryAccepted = async ({
  sellerId,
  clientId,
  itemName,
}: {
  sellerId: mongoose.Types.ObjectId;
  clientId: mongoose.Types.ObjectId;
  itemName?: string;
}) => {
  const seller = await User.findById(sellerId).select('name email');
  const client = await User.findById(clientId).select('name profileImage');

  if (!seller || !client) return;

  const text = `${client.name} potvrdil(a) prevzatie príslušenstva z objednávky${itemName ? ` „${itemName}“` : ''}.`;

  const payload = {
    userId: clientId,
    receiverId: sellerId,
    userMsg: { image: client.profileImage || '', text, photos: [] },
    type: 'GearDeliveryAccepted',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (seller.email) {
    sendGearDeliveryAcceptedEmail({
      sentTo: seller.email,
      receiverName: seller.name || '',
      clientName: client.name || '',
      itemName,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForGearDeliveryDeclined = async ({
  sellerId,
  clientId,
  itemName,
  reason,
}: {
  sellerId: mongoose.Types.ObjectId;
  clientId: mongoose.Types.ObjectId;
  itemName?: string;
  reason?: string;
}) => {
  const seller = await User.findById(sellerId).select('name email');
  const client = await User.findById(clientId).select('name profileImage');

  if (!seller || !client) return;

  const text = `${client.name} odmietol/odmietla potvrdiť prevzatie príslušenstva z objednávky${itemName ? ` „${itemName}“` : ''}${reason ? `. Dôvod: "${reason}"` : '.'}`;

  const payload = {
    userId: clientId,
    receiverId: sellerId,
    userMsg: { image: client.profileImage || '', text, photos: [] },
    type: 'GearDeliveryDeclined',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (seller.email) {
    sendGearDeliveryDeclinedEmail({
      sentTo: seller.email,
      receiverName: seller.name || '',
      clientName: client.name || '',
      itemName,
      reason,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForGearOrderCancelled = async ({
  cancelledBy,
  clientId,
  itemName,
  reason,
}: {
  cancelledBy: mongoose.Types.ObjectId;
  clientId: mongoose.Types.ObjectId;
  itemName?: string;
  reason?: string;
}) => {
  const canceller = await User.findById(cancelledBy).select('name profileImage');
  const client = await User.findById(clientId).select('name email');

  if (!canceller || !client) return;

  const text = `${canceller.name} zrušil(a) Vašu objednávku z bazára${itemName ? ` „${itemName}“` : ''}${reason ? `. Dôvod: „${reason}“` : '.'}`;

  const payload = {
    userId: cancelledBy,
    receiverId: clientId,
    userMsg: { image: canceller.profileImage || '', text, photos: [] },
    type: 'GearOrderCancelled',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (client.email) {
    sendGearOrderCancelledEmail({
      sentTo: client.email,
      receiverName: client.name || '',
      cancelledByName: canceller.name || '',
      itemName,
      reason,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForGearOrderSold = async ({
  sellerId,
  clientId,
  items,
}: {
  sellerId: mongoose.Types.ObjectId;
  clientId: mongoose.Types.ObjectId;
  items: { orderId: string; itemName: string; price: number }[];
}) => {
  const seller = await User.findById(sellerId).select('name email');
  const client = await User.findById(clientId).select('name profileImage');

  if (!seller || !client || !items.length) return;

  const itemNames = items.map((i) => i.itemName).join(', ');
  const text = items.length > 1
    ? `${client.name} si kúpil(a) ${items.length} kusov príslušenstva z Vašej ponuky: ${itemNames}.`
    : `${client.name} si kúpil(a) Vaše príslušenstvo „${itemNames}“.`;

  const payload = {
    userId: clientId,
    receiverId: sellerId,
    userMsg: { image: client.profileImage || '', text, photos: [] },
    type: 'GearOrderSold',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (seller.email) {
    sendGearOrderSoldEmail({
      sentTo: seller.email,
      receiverName: seller.name || '',
      clientName: client.name || '',
      items,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForWorkshopApproved = async ({
  receiverId,
  workshopTitle,
}: {
  receiverId: mongoose.Types.ObjectId;
  workshopTitle: string;
}) => {
  const receiver = await User.findById(receiverId).select('name email');

  if (!receiver) return;

  const text = `Váš kurz „${workshopTitle}“ bol schválený a je teraz zverejnený na platforme FRAFOL.`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: { image: '', text, photos: [] },
    type: 'WorkshopApproved',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendWorkshopApprovedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      workshopTitle,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForWorkshopDeclined = async ({
  receiverId,
  workshopTitle,
  reason,
}: {
  receiverId: mongoose.Types.ObjectId;
  workshopTitle: string;
  reason: string;
}) => {
  const receiver = await User.findById(receiverId).select('name email');

  if (!receiver) return;

  const text = `Je nám ľúto, ale Váš kurz „${workshopTitle}“ nebol schválený na zverejnenie na platforme FRAFOL. Dôvod: „${reason}“`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: { image: '', text, photos: [] },
    type: 'WorkshopDeclined',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendWorkshopDeclinedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      workshopTitle,
      reason,
    }).catch((err) => console.error('Email failed:', err));
  }
};

export const sentNotificationForWorkshopNewParticipant = async ({
  instructorId,
  participantId,
  workshopTitle,
  workshopDate,
  workshopTime,
}: {
  instructorId: mongoose.Types.ObjectId;
  participantId: mongoose.Types.ObjectId;
  workshopTitle: string;
  workshopDate?: string;
  workshopTime?: string;
}) => {
  const instructor = await User.findById(instructorId).select('name email');
  const participant = await User.findById(participantId).select('name profileImage');

  if (!instructor || !participant) return;

  const text = `${participant.name} sa práve prihlásil(a) na Váš kurz „${workshopTitle}“.`;

  const payload = {
    userId: participantId,
    receiverId: instructorId,
    userMsg: { image: participant.profileImage || '', text, photos: [] },
    type: 'WorkshopNewParticipant',
  };

  await emitNotification(payload).catch((err) => console.error('Socket error:', err));

  if (instructor.email) {
    sendWorkshopNewParticipantEmail({
      sentTo: instructor.email,
      receiverName: instructor.name || '',
      participantName: participant.name || '',
      workshopTitle,
      workshopDate,
      workshopTime,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForPackageApproved = async ({
  receiverId,
  packageTitle,
}: {
  receiverId: mongoose.Types.ObjectId;
  packageTitle: string;
}) => {
  const receiver = await User.findById(receiverId).select('name email');

  if (!receiver) return;

  const text = `Váš balík „${packageTitle}“ bol schválený a je teraz dostupný na platforme FRAFOL.`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: {
      image: '',
      text,
      photos: [],
    },
    type: 'PackageApproved',
  };

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendPackageApprovedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      packageTitle,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForPackageDeclined = async ({
  receiverId,
  packageTitle,
  reason,
}: {
  receiverId: mongoose.Types.ObjectId;
  packageTitle: string;
  reason: string;
}) => {

  const receiver = await User.findById(receiverId).select('name email');


  if (!receiver) return;

  const text = `Váš balík „${packageTitle}“ nebol schválený na zverejnenie na platforme FRAFOL. Dôvod: „${reason}“`;

  const payload = {
    userId: receiverId,
    receiverId,
    userMsg: {
      image: '',
      text,
      photos: [],
    },
    type: 'PackageDeclined',
  };

  console.log("payload =>>> ", payload);

  await emitNotification(payload).catch((err) =>
    console.error('Socket error:', err),
  );

  if (receiver.email) {
    sendPackageDeclinedEmail({
      sentTo: receiver.email,
      receiverName: receiver.name || '',
      packageTitle,
      reason,
    }).catch((err) => console.error('Email failed:', err));
  }
};


export const sentNotificationForRefundRequired = async ({
  cancelledBy,
  customerId,
  orderId,
  serviceType,
  paidAmount,
}: {
  cancelledBy: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  serviceType?: string;
  paidAmount?: number;
}) => {
  const canceller = await User.findById(cancelledBy).select('name role companyName profileImage');
  const customer = await User.findById(customerId).select('email');
  const admins = await User.find({ role: {
    $in: [USER_ROLE.ADMIN, USER_ROLE.SUPER_ADMIN],
  }, isDeleted: false }).select('_id name email');

  if (!canceller || !admins.length) return;

  const amountText = paidAmount !== undefined ? ` Zaplatená suma: ${paidAmount.toFixed(2)} EUR.` : '';
  const customerEmailText = customer?.email ? ` Zákazník: ${customer.email}.` : '';
  const text = `Objednávka č. ${orderId} (${serviceType?.trim() || 'služba'}) bola zrušená používateľom ${canceller.name}. Môže byť potrebné vrátenie platby.${customerEmailText}${amountText}`;

  await Promise.all(
    admins.map(async (admin) => {
      const payload = {
        userId: cancelledBy,
        receiverId: admin._id as any,
        userMsg: {
          image: canceller.profileImage || '',
          text,
          photos: [],
        },
        type: 'RefundRequired',
      };

      await emitNotification(payload).catch((err) =>
        console.error('Socket error:', err),
      );

      if (admin.email) {
        sendRefundRequiredEmail({
          sentTo: admin.email,
          adminName: admin.name || '',
          cancellerName: canceller.name || '',
          orderId: orderId.toString(),
          serviceType,
          customerEmail: customer?.email,
          paidAmount,
        }).catch((err) => console.error('Email failed:', err));
      }
    }),
  );
};


export const sendNotificationForNewMessage = async ({
  senderId,
  receiverId,
  messageText,
}: {
  senderId: mongoose.Types.ObjectId;
  receiverId: mongoose.Types.ObjectId;
  messageText: string;
}) => {
  // ðŸ”¹ Fetch sender & receiver
  const sender = await User.findById(senderId).select('name profileImage');
  const receiver = await User.findById(receiverId).select('name email emailNotificationsEnabled');

  if (!sender || !receiver) {
    throw new AppError(404, 'Používateľ pre upozornenie na správu sa nenašiel');
  }

  // ðŸ”” Emit unread message count to receiver via socket
  emitMessage(receiverId.toString()).catch((err) =>
    console.error('Message count socket emit failed:', err),
  );

  // âœ‰ï¸ Send email
  if (receiver.email && receiver.emailNotificationsEnabled !== false) {
    sendNewMessageEmail({
      sentTo: receiver.email,
      receiverId: receiver._id.toString(),
      receiverName: receiver.name || '',
      senderName: sender.name || '',
      messageText,
    }).catch((err) =>
      console.error('Email notification failed:', err),
    );
  }

};
