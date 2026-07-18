import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import { requestId } from './src/middlewares/requestId.middleware.js';
import { bookRoutes } from './src/modules/book/index.js';

const app = express()
const PORT = process.env.PORT || 5000;


app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(requestId);

app.get('/',(_req, res)=>{
    return res.status(200).json({ success :true , message: "Server is running"})
})

app.use('/api/books', bookRoutes);

app.use((_req, res, next)=>{
  return res.status(404).json({success: false, message: "Route not found"})
})

app.listen(PORT, ()=>{
   console.log(`Server is running on port ${PORT}`);
})
