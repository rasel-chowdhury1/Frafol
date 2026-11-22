import { Router } from 'express';
import { messageController } from './message.controller';
import auth from '../../middleware/auth';
import { USER_ROLE } from '../user/user.constants';
import fileUpload from '../../middleware/fileUpload';
import parseData from '../../middleware/parseData';
const upload = fileUpload();

export const messageRoutes = Router();

messageRoutes
  .post(
    '/send', 
    auth('user', 'admin', USER_ROLE.COMPANY), 
    messageController.sendMessage
  )


  .post(
    "/file-upload", 
    auth(USER_ROLE.USER, USER_ROLE.PHOTOGRAPHER, USER_ROLE.VIDEOGRAPHER, USER_ROLE.BOTH, USER_ROLE.COMPANY, USER_ROLE.ADMIN, USER_ROLE.SUPER_ADMIN),
    upload.fields([
          { name: 'images', maxCount: 10 },
      ]),
    parseData(),
    messageController.fileUpload
)
  

  .patch(
    '/update/:msgId', 
    auth('user', 'admin'),
    messageController.updateMessage
  )

.patch(
    '/seen/:chatId',
    auth(
      'user',
      'admin'
    ),
    messageController.seenMessage,
  )

.patch(
    '/approve/:messageId',
    messageController.approveMessage,
  )

  .patch(
    '/reject/:messageId',
    messageController.rejectMessage,
  )

  .delete(
    '/delete/:msgId', 
    auth('user', 'admin'),
    messageController.deleteMessage
  )

  .get(
    '/pending', 
    // auth('user', 'admin'),
    messageController.getAllPendingMessages
  )

  .get(
    '/:chatId', 
    auth(USER_ROLE.USER, USER_ROLE.PHOTOGRAPHER, USER_ROLE.VIDEOGRAPHER, USER_ROLE.BOTH, USER_ROLE.ADMIN, USER_ROLE.COMPANY, USER_ROLE.SUPER_ADMIN),
    messageController.getMessagesForChat
  );

